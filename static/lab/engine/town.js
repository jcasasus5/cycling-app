// Houses from the mapped footprints, with gabled roofs and procedural facades.
import { builder, CONCRETE, FACADE, MASONRY, ROOF } from "./build.js?v=2";
import { hash } from "./flora.js";
import { KX, KZ } from "./land.js?v=2";

export const BLOCK = 400;

function area(ring) {
  let s = 0;
  ring.forEach(([x, z], i) => {
    const [u, v] = ring[(i + 1) % ring.length];
    s += x * v - u * z;
  });
  return s / 2;
}

// Smallest rectangle aligned with one of the sides.
function rectangle(ring) {
  let best;
  ring.forEach(([x, z], i) => {
    const [u, v] = ring[(i + 1) % ring.length], l = Math.hypot(u - x, v - z);
    if (l < 1) return;
    const a = [(u - x) / l, (v - z) / l];
    let p0 = Infinity, p1 = -Infinity, q0 = Infinity, q1 = -Infinity;
    for (const [s, t] of ring) {
      const p = s * a[0] + t * a[1], q = t * a[0] - s * a[1];
      p0 = Math.min(p0, p); p1 = Math.max(p1, p); q0 = Math.min(q0, q); q1 = Math.max(q1, q);
    }
    const size = (p1 - p0) * (q1 - q0);
    if (!best || size < best.size) best = { size, a, p0, p1, q0, q1 };
  });
  return best;
}

export function houses(land, path, buildings, fr) {
  const blocks = new Map(), [lon, lat] = path.points[0];
  buildings.forEach(([height, base, outline], id) => {
    let ring = outline.map(([x, y]) => [(x - lon) * KX, (lat - y) * KZ]);
    const [fx, fz] = ring[0], [lx, lz] = ring.at(-1);
    if (ring.length > 3 && Math.hypot(fx - lx, fz - lz) < 0.05) ring.pop();
    const surface = area(ring);
    if (Math.abs(surface) < 9) return;
    if (surface < 0) ring = ring.reverse();
    const cx = ring.reduce((s, p) => s + p[0], 0) / ring.length, cz = ring.reduce((s, p) => s + p[1], 0) / ring.length;
    const key = Math.floor(cx / BLOCK) * 65536 + Math.floor(cz / BLOCK);
    if (!blocks.has(key)) blocks.set(key, { list: [], x: (Math.floor(cx / BLOCK) + 0.5) * BLOCK, z: (Math.floor(cz / BLOCK) + 0.5) * BLOCK });
    const near = path.nearest(cx, cz);
    blocks.get(key).list.push({ id, height: Math.max(2.6, height), base, ring, cx, cz, surface: Math.abs(surface), near: near?.distance ?? 99 });
  });
  function build(block) {
    const list = block.list, b = builder([block.x, list[0].base, block.z]);
    for (const { id, height, base, ring, cx, cz, surface } of list) {
      const pick = (k) => hash(id, k, 77);
      const plaster = (fr ? [0xd8cdb8, 0xe2dac8, 0xc7bba6, 0xd9c7a4, 0xb8ab99] : [0xe2d6bf, 0xeee6d6, 0xd5bf9b, 0xd9cbb6, 0xc9a986])[Math.floor(pick(1) * 5)];
      const tiles = fr ? [0x4a4e55, 0x555860, 0x3f4349, 0x5d5a5a][Math.floor(pick(2) * 4)] : [0x9c5236, 0xa9603f, 0x8a4a33, 0xa66a4a][Math.floor(pick(2) * 4)];
      const top = base + height, floors = Math.max(1, Math.round(height / 2.9)), stone = pick(3) < (fr ? 0.3 : 0.22);
      const rect = rectangle(ring), regular = rect && surface / rect.size > 0.72 && rect.size < 900;
      const roof = regular ? Math.min(4, 0.36 * Math.min(rect.p1 - rect.p0, rect.q1 - rect.q0)) * (fr ? 1.35 : 0.85) : 0;
      ring.forEach(([x, z], i) => {
        const [u, v] = ring[(i + 1) % ring.length], l = Math.hypot(u - x, v - z);
        const n = l < 2 ? 0 : Math.max(1, Math.round(l / 3.1)), low = base - 6;
        const wall = (y0, y1, f0, f1, hex, kind, seed) => b.face(
          [[u, y0, v], [x, y0, z], [x, y1, z], [u, y1, v]], hex, kind,
          kind === FACADE ? [[n || 0.01, f0], [0, f0], [0, f1], [n || 0.01, f1]] : [[l, y0], [0, y0], [0, y1], [l, y1]], seed);
        wall(low, base + 0.5, 0, 1, 0x9d9485, MASONRY, 0);
        if (stone && n < 1) wall(base + 0.5, top, 0, 1, 0xb3a894, MASONRY, 0);
        else wall(base + 0.5, top, 0.02, n ? floors : 0.02, stone ? 0xc4b8a2 : plaster, FACADE, pick(4) + 0.001);
      });
      if (regular) {
        let { a, p0, p1, q0, q1 } = rect, across = [-a[1], a[0]];
        if (p1 - p0 < q1 - q0) {
          [a, across] = [across, [-a[0], -a[1]]];
          [p0, p1, q0, q1] = [q0, q1, -p1, -p0];
        }
        const over = 0.45, mid = (q0 + q1) / 2, drop = roof * over / ((q1 - q0) / 2);
        const at = (p, q, y) => [p * a[0] + q * across[0], y, p * a[1] + q * across[1]];
        const run = Math.hypot((q1 - q0) / 2 + over, roof + drop), L = p1 - p0 + 2 * over;
        for (const [q, s] of [[q0 - over, 1], [q1 + over, -1]]) {
          const eave = [at(p0 - over, q, top - drop + 0.12), at(p1 + over, q, top - drop + 0.12)];
          const ridge = [at(p0 - over, mid, top + roof + 0.12), at(p1 + over, mid, top + roof + 0.12)];
          const quad = s > 0 ? [eave[1], eave[0], ridge[0], ridge[1]] : [eave[0], eave[1], ridge[1], ridge[0]];
          b.face(quad, tiles, ROOF, [[L, 0], [0, 0], [0, run], [L, run]]);
          const lower = quad.map(([x, y, z]) => [x, y - 0.17, z]);
          b.face([quad[1], quad[0], lower[0], lower[1]], 0x5b4636, CONCRETE);
          for (const [i, j] of [[0, 3], [1, 2]]) b.face([quad[i], quad[j], lower[j], lower[i]], 0x5b4636, CONCRETE);
        }
        for (const p of [p0, p1]) {
          const g = [at(p, q0, top), at(p, q1, top), at(p, mid, top + roof)];
          b.face(p === p0 ? g : g.reverse(), stone ? 0xc4b8a2 : plaster, FACADE, [[0.02, 0.02], [0.02, 0.02], [0.02, 0.02]], 0.5);
        }
        // Chimney.
        if (surface > 45 && pick(5) < 0.75) {
          const c = at(p0 + (p1 - p0) * (0.2 + 0.6 * pick(6)), mid + (q1 - q0) * 0.12, top + roof + 0.15);
          b.box(c, [a[0] * 0.3, 0, a[1] * 0.3], [0, 0.75, 0], [across[0] * 0.24, 0, across[1] * 0.24], 0xa79c8b, CONCRETE);
        }
      } else {
        // Irregular blocks: low hipped roof towards the centre.
        const lift = Math.min(2.4, Math.sqrt(surface) * 0.13);
        ring.forEach(([x, z], i) => {
          const [u, v] = ring[(i + 1) % ring.length], s = 0.42, l = Math.hypot(u - x, v - z);
          const q = [[u, top, v], [x, top, z], [cx + (x - cx) * s, top + lift, cz + (z - cz) * s], [cx + (u - cx) * s, top + lift, cz + (v - cz) * s]];
          b.face(q, tiles, ROOF, [[l, 0], [0, 0], [l * 0.3, 3], [l * 0.7, 3]]);
        });
        b.face(ring.map(([x, z]) => [cx + (x - cx) * 0.42, top + lift, cz + (z - cz) * 0.42]).reverse(), tiles, ROOF, ring.map(([x, z]) => [x, z]));
      }
    }
    return b;
  }
  return { cells: [...blocks.values()], build };
}
