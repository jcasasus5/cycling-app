// Route, relief and roadside sections decoded from the files of each climb.
const KX = 81200, KZ = 111100;
export const LATERAL = [0, 0.6, 1.5, 2.8, 4.5, 7, 10.5, 15, 21, 28];
const FAR = [360, 400];

export async function gunzip(url) {
  const response = await fetch(url);
  if (!response.ok) throw Error("No se pudo cargar " + url);
  let bytes = new Uint8Array(await response.arrayBuffer());
  // Some servers already inflate files that look like gzip.
  if (bytes[0] === 0x1f && bytes[1] === 0x8b)
    bytes = new Uint8Array(await new Response(
      new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip")),
    ).arrayBuffer());
  return bytes;
}

// Undo the horizontal deltas and byte planes written by scripts/paisaje.py.
export function unpack(bytes, shapes) {
  let at = 0;
  const out = shapes.map(([rows, cols]) => {
    const n = rows * cols, a = new Int16Array(n);
    for (let j = 0, k = 0; j < rows; j++)
      for (let i = 0, sum = 0; i < cols; i++, k++) {
        sum = ((sum + (bytes[at + k] | (bytes[at + n + k] << 8))) << 16) >> 16;
        a[k] = sum;
      }
    at += 2 * n;
    return a;
  });
  if (at !== bytes.length) throw Error("Relieve incompleto");
  return out;
}

const mix = (a, b, t) => a + (b - a) * t;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

export function route(points, rows) {
  const n = points.length, end = (n - 1) * 5;
  const [lon, lat] = points[0];
  const xs = new Float64Array(n), ys = new Float64Array(n), zs = new Float64Array(n);
  points.forEach(([x, y, h], i) => {
    xs[i] = (x - lon) * KX;
    ys[i] = h;
    zs[i] = (lat - y) * KZ;
  });
  const axis = (a, i, t) => {
    const b = a[i], c = a[i + 1];
    const p = i ? a[i - 1] : 2 * b - c, q = i + 2 < n ? a[i + 2] : 2 * c - b;
    return b + 0.5 * t * (c - p + t * (2 * p - 5 * b + 4 * c - q + t * (3 * (b - c) + q - p)));
  };
  // Writes x, y, z at a distance along the road. Straight beyond both ends.
  function at(m, out = [0, 0, 0]) {
    const i = clamp(Math.floor(m / 5), 0, n - 2), t = m / 5 - i;
    if (t < 0 || t > 1) {
      out[0] = mix(xs[i], xs[i + 1], t);
      out[1] = mix(ys[i], ys[i + 1], t);
      out[2] = mix(zs[i], zs[i + 1], t);
    } else {
      out[0] = axis(xs, i, t);
      out[1] = axis(ys, i, t);
      out[2] = axis(zs, i, t);
    }
    return out;
  }
  const a = [0, 0, 0], b = [0, 0, 0];
  // Horizontal unit vector to the right of the direction of travel.
  function right(m, out = [0, 0]) {
    at(m - 2.5, a);
    at(m + 2.5, b);
    const dx = b[0] - a[0], dz = b[2] - a[2], l = Math.hypot(dx, dz) || 1;
    out[0] = -dz / l;
    out[1] = dx / l;
    return out;
  }
  const slope = (m) => (at(m + 2.5, a)[1] - at(m - 2.5, b)[1]) / 5;
  function half(m) {
    const f = clamp(m / 5, 0, n - 1), i = Math.floor(f);
    return mix(rows[i][0], rows[Math.min(i + 1, n - 1)][0], f - i) / 200;
  }
  const row = (m) => rows[clamp(Math.floor(m / 5), 0, n - 1)];
  // Darkness under a roof grows with the distance to daylight.
  const shade = new Float32Array(n);
  for (const order of [1, -1])
    for (let k = 0, run = 0; k < n; k++) {
      const i = order > 0 ? k : n - 1 - k, level = rows[i][1];
      run = level < 0 ? run + 5 : 0;
      const v = level === -1 ? 1 - Math.exp(-run / 14) : level === -2 ? 0.42 : 0;
      shade[i] = order > 0 ? v : Math.min(shade[i], v);
    }
  function dark(m) {
    const f = clamp(m / 5, 0, n - 1), i = Math.floor(f);
    return mix(shade[i], shade[Math.min(i + 1, n - 1)], f - i);
  }
  // Buckets of 32 m to find the closest stretch of road.
  const grid = new Map(), key = (i, j) => i * 65536 + j;
  for (let i = 0; i < n; i++) {
    const k = key(Math.floor(xs[i] / 32), Math.floor(zs[i] / 32));
    grid.get(k)?.push(i) ?? grid.set(k, [i]);
  }
  function nearest(x, z) {
    const u = Math.floor(x / 32), v = Math.floor(z / 32);
    let best = Infinity, index = -1;
    for (let i = u - 1; i <= u + 1; i++)
      for (let j = v - 1; j <= v + 1; j++)
        for (const p of grid.get(key(i, j)) || []) {
          const d = (xs[p] - x) ** 2 + (zs[p] - z) ** 2;
          if (d < best) {
            best = d;
            index = p;
          }
        }
    return index < 0 ? null : { index, distance: Math.sqrt(best) };
  }
  return { points, rows, n, end, xs, ys, zs, at, right, slope, half, row, dark, nearest };
}

export async function land(base, id, path, scene) {
  const [west, north, width, height, nx, ny] = scene.grid;
  const [mesh, ridge, table] = unpack(await gunzip(base + "assets/" + id + "-relief.bin"), [
    [ny, nx], [FAR[1], FAR[0]], [22, 2 * path.n - 1],
  ]);
  const [lon, lat] = path.points[0];
  const x0 = (west - lon) * KX, z0 = (lat - north) * KZ;
  const w = width * KX, h = height * KZ, cx = w / nx, cz = h / ny;
  // Height of the coarse valley mesh, following the same diagonal as its triangles.
  function valley(x, z) {
    const u = clamp((x - x0) / cx - 0.5, 0, nx - 1.001), v = clamp((z - z0) / cz - 0.5, 0, ny - 1.001);
    const i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j, k = j * nx + i;
    return (mesh[k] * (1 - Math.max(a, b)) + mesh[k + 1] * Math.max(a - b, 0) +
      mesh[k + nx] * Math.max(b - a, 0) + mesh[k + nx + 1] * Math.min(a, b)) / 10;
  }
  // Sections every 2.5 m, twice as dense as the altimetry.
  const n = 2 * path.n - 1, rowAt = (m) => clamp(m / 2.5, 0, n - 1);
  const reach = (m, side) => {
    const f = rowAt(m), i = Math.floor(f), j = Math.min(i + 1, n - 1), k = (side < 0 ? 20 : 21) * n;
    return mix(table[k + i], table[k + j], f - i) / 100;
  };
  // Height above the road of vertex c of the section, on one side.
  const section = (m, side, c) => {
    const f = rowAt(m), i = Math.floor(f), j = Math.min(i + 1, n - 1), k = ((side < 0 ? 0 : 10) + c) * n;
    return mix(table[k + i], table[k + j], f - i) / 100;
  };
  const p = [0, 0, 0], r = [0, 0];
  // Ground level, and distance to the edge of the closest road.
  function ground(x, z) {
    const near = path.nearest(x, z);
    if (!near || near.distance > 31) return { y: valley(x, z), edge: near ? near.distance - 3 : 60, m: 0 };
    let m = near.index * 5;
    path.at(m, p);
    path.right(m, r);
    m += (x - p[0]) * r[1] - (z - p[2]) * r[0];
    path.at(m, p);
    path.right(m, r);
    const offset = (x - p[0]) * r[0] + (z - p[2]) * r[1], side = offset < 0 ? -1 : 1;
    const edge = Math.abs(offset) - path.half(m);
    if (edge <= 0) return { y: p[1], edge, m, side };
    if (edge >= LATERAL[9]) return { y: valley(x, z), edge, m, side };
    let c = 0;
    while (LATERAL[c + 1] < edge) c++;
    const t = (edge - LATERAL[c]) / (LATERAL[c + 1] - LATERAL[c]);
    return { y: p[1] + mix(section(m, side, c), section(m, side, c + 1), t), edge, m, side };
  }
  return { path, mesh, ridge, nx, ny, x0, z0, w, h, cx, cz, west, north, width, height, valley, ground, section, reach, lon, lat };
}
export { KX, KZ, FAR, mix, clamp };
