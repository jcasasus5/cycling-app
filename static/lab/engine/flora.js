// Forest, shrubs and grass. Trees come from the canopy map of each climb.
import * as T from "../three/three.module.min.js";
import { bitmap, photo, pixels } from "./light.js";
import { clamp, mix } from "./land.js?v=2";
import { stream } from "./stream.js";

const KINDS = ["pine", "fir", "leaf", "oak"];
const TILE = 192;
export const NEAR = 78; // Beyond this distance trees are impostors.
const FIELDS = 8; // x, y, z, scale, turn, kind + tint, lean, girth

// Repeatable noise from integer coordinates.
export function hash(x, y, s = 0) {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(s, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1103515245);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function conifers(biome, altitude) {
  const s = biome.share;
  if (altitude <= s[0][0]) return s[0][1];
  for (let i = 1; i < s.length; i++)
    if (altitude < s[i][0]) return mix(s[i - 1][1], s[i][1], (altitude - s[i - 1][0]) / (s[i][0] - s[i - 1][0]));
  return s.at(-1)[1];
}

// Trees and shrubs of one square of the valley. Pure function, no graphics.
export function plant(land, biome, cover, x0, z0, size = TILE) {
  const trees = KINDS.map(() => []), shrubs = [];
  const { data, width, height } = cover;
  const CELL = 4.4;
  const i0 = Math.ceil(x0 / CELL), j0 = Math.ceil(z0 / CELL), n = Math.floor(size / CELL);
  for (let j = j0; j < j0 + n + 1; j++)
    for (let i = i0; i < i0 + n + 1; i++) {
      const x = (i + 0.95 * hash(i, j, 1) - 0.47) * CELL, z = (j + 0.95 * hash(i, j, 2) - 0.47) * CELL;
      if (i * CELL >= x0 + size || j * CELL >= z0 + size) continue;
      const u = Math.floor((x - land.x0) / land.w * width), v = Math.floor((z - land.z0) / land.h * height);
      if (u < 1 || v < 1 || u >= width - 1 || v >= height - 1) continue;
      const k = (v * width + u) * 4, top = data[k] / 8, bush = data[k + 1];
      const pick = hash(i, j, 3);
      if (top > 2.4) {
        const crown = CELL / (0.26 * top + 1.7);
        if (pick > crown * crown) {
          // Undergrowth at the feet of the taller trees.
          if (top > 6 && hash(i, j, 9) < 0.2) shrub(x, z, i, j, 0.75);
          continue;
        }
        const g = land.ground(x, z);
        if (g.edge < 2.6 + top * 0.05) continue;
        const cone = hash(i, j, 4) < conifers(biome, g.y);
        const h = top * (0.74 + 0.34 * hash(i, j, 5));
        // Low crowns would reach over the road at the height of the rider.
        if (h < 9 && g.edge < 1.8 + h * 0.3) continue;
        const kind = cone ? (biome.conifer === "fir" ? 1 : 0) : h < 7.5 ? 3 : 2;
        const native = [20.5, 19.03, 19.52, 5.06][kind], scale = h / native;
        const girth = [1.05, 1.12, 0.72, 0.95][kind] * (0.88 + 0.3 * hash(i, j, 6)) * (cone && h < 10 ? 1.25 : 1);
        trees[kind].push(x, g.y - 0.12 - scale * 0.1, z, scale, hash(i, j, 7) * 6.2832, kind + 0.98 * hash(i, j, 8), hash(i, j, 10) - 0.5, girth);
      } else if (bush < 250 && bush > 20 && pick < bush / 260) shrub(x, z, i, j, 0.8 + 0.7 * hash(i, j, 5));
    }
  function shrub(x, z, i, j, scale) {
    const g = land.ground(x, z);
    if (g.edge < 1.9) return;
    shrubs.push(x, g.y - 0.08, z, scale * (0.55 + 0.5 * hash(i, j, 11)), hash(i, j, 7) * 6.2832, 0.98 * hash(i, j, 8), hash(i, j, 12) < 0.5 ? 0 : 1, 1.35);
  }
  return { trees: trees.map((a) => new Float32Array(a)), all: new Float32Array(trees.flat()), shrubs: new Float32Array(shrubs) };
}

function cardTree(spec) {
  const position = [], normal = [], uv = [], tint = [], index = [];
  const low = Math.min(...spec.cards.map((c) => c[1])), high = spec.height, middle = mix(low, high, 0.38);
  const spread = spec.half;
  for (const [cx, cy, cz, ax, ay, az, bx, by, bz, u0, v0, u1, v1] of spec.cards) {
    const k = position.length / 3;
    for (const [s, t] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const x = cx + s * ax + t * bx, y = cy + s * ay + t * by, z = cz + s * az + t * bz;
      position.push(x, y, z);
      // Crowns are lit as rounded volumes, not as loose cards.
      const n = new T.Vector3(x / spread, (y - middle) / (high - low) * 1.5, z / spread).normalize();
      normal.push(n.x, n.y, n.z);
      uv.push(s < 0 ? u0 : u1, t < 0 ? v1 : v0);
      const rim = Math.min(1, Math.hypot(x, z) / spread + Math.max(0, (y - low) / (high - low)) * 0.5);
      tint.push(0, 0, 0, 0.6 + 0.4 * rim);
    }
    index.push(k, k + 1, k + 2, k, k + 2, k + 3);
  }
  const SIDES = 6;
  spec.trunk.forEach(([x, y, z, r, R, G, B], i) => {
    const k = position.length / 3;
    const slim = spec.half > 10 ? 0.5 : 1, radius = slim * (i > 1 ? Math.min(r, spec.trunk[1][3] * (1 - i / 12)) : r);
    for (let s = 0; s <= SIDES; s++) {
      const a = (s / SIDES) * Math.PI * 2;
      position.push(x + radius * Math.cos(a), y, z + radius * Math.sin(a));
      normal.push(Math.cos(a), 0, Math.sin(a));
      uv.push(-1, -1);
      // Bark is greyer than the averaged photograph of the trunk.
      const grey = (R + G + B) / 3;
      tint.push(...[R, G, B].map((v) => (mix(v, grey, 0.6) / 255) ** 2.2), 0.85);
      if (i && s) index.push(k + s - 1 - SIDES - 1, k + s - 1, k + s, k + s - 1 - SIDES - 1, k + s, k + s - SIDES - 1);
    }
  });
  const g = new T.InstancedBufferGeometry();
  g.setAttribute("position", new T.Float32BufferAttribute(position, 3));
  g.setAttribute("normal", new T.Float32BufferAttribute(normal, 3));
  g.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
  g.setAttribute("tint", new T.Float32BufferAttribute(tint, 4));
  g.setIndex(index);
  return g;
}

function instances(geometry, data) {
  const buffer = new T.InstancedInterleavedBuffer(data, FIELDS);
  geometry.setAttribute("spot", new T.InterleavedBufferAttribute(buffer, 4, 0));
  geometry.setAttribute("look", new T.InterleavedBufferAttribute(buffer, 4, 4));
  return buffer;
}

const TREE = `
attribute vec4 spot, look, tint;
varying vec2 vUV;
varying vec4 vTint;
varying vec2 vLook;
uniform float time;
vec3 tree() {
  vec3 p = position;
  p.xz *= look.w;
  p.x += look.z * p.y * .05;
  float c = cos(look.x), s = sin(look.x);
  p = vec3(c * p.x + s * p.z, p.y, c * p.z - s * p.x) * spot.w;
  // Slow sway of the trunk and quicker flutter of the branches.
  float bend = p.y * p.y * .00042;
  float gust = .6 + .4 * sin(time * .35 + spot.x * .013);
  p.x += bend * gust * sin(time * .9 + spot.x * .21 + spot.z * .13);
  p.z += bend * gust * cos(time * .8 + spot.z * .17);
  p.y += tint.a * (1. - step(uv.x, -.5)) * .035 * gust * sin(time * 2.6 + p.x * 1.7 + p.z * 2.1 + spot.x);
  return p + spot.xyz;
}`;

const CUTOUT = `
// Mipmaps shrink thin leaves. Give back the coverage they lose.
float coverage(sampler2D map, vec2 uv, vec2 size, float a) {
  vec2 dx = dFdx(uv * size), dy = dFdy(uv * size);
  float level = max(0., .5 * log2(max(dot(dx, dx), dot(dy, dy))));
  a *= 1. + level * .24;
  return clamp((a - .42) / max(fwidth(a), .08) + .5, 0., 1.);
}
vec3 leaves(vec3 c, vec3 n, vec2 xz, float shadow, float open) {
  vec2 l = lightAt(xz);
  float d = dot(n, sunDir);
  float wrap = max(0., (d + .35) / 1.35);
  // Light through the leaves when looking towards the sun.
  float through = pow(max(0., dot(normalize(vRel), sunDir)), 3.) * .3 + .07;
  vec3 direct = sunColor * l.x * shadow * (wrap + through * vec3(.85, 1., .42));
  return c * (direct * open + ambient(n) * l.y * open * 1.05);
}`;

const VARIETY = `
vec3 variety(vec3 c, float pick, float kind) {
  // Spanish and Pyrenean woods never show a single green.
  vec3 warm = vec3(1.2, 1.06, .85), cool = vec3(.82, .95, .95);
  return c * mix(cool, warm, pick) * mix(.84, 1.2, fract(pick * 7.3));
}`;

export async function forest(light, land, biome, coverImage, base, tasks, world) {
  const spec = await fetch(base + "flora/flora.json").then((r) => r.json());
  const used = KINDS.filter((k) => k !== (biome.conifer === "fir" ? "pine" : "fir"));
  const load = async (name) => photo(await bitmap(base + "flora/" + name + ".webp"), { anisotropy: 2 });
  const maps = {};
  await Promise.all([...used, "trees-far", "bush-far"].map(async (k) => (maps[k] = await load(k))));
  const cover = pixels(coverImage);
  // The palette of each atlas moved towards the greens of the mountain.
  const GREEN = {
    pine: [0.5, 0.74, 0.44], fir: [0.34, 0.5, 0.42], leaf: [0.54, 0.75, 0.44], oak: [0.33, 0.47, 0.36], bush: [0.45, 0.58, 0.38],
  };

  const near = used.map((kind) => {
    const geometry = cardTree(spec[kind]), capacity = 1800;
    const data = new Float32Array(capacity * FIELDS), buffer = instances(geometry, data);
    buffer.setUsage(T.DynamicDrawUsage);
    geometry.instanceCount = 0;
    const own = { leafMap: { value: maps[kind] }, green: { value: new T.Vector3(...GREEN[kind]) } };
    const material = light.material({
      uniforms: own, side: T.DoubleSide, alphaToCoverage: true,
      vertex: TREE + VARIETY + `
        void main() {
          vec3 p = tree();
          vRel = p - cameraPosition;
          float c = cos(look.x), s = sin(look.x);
          vNormal = vec3(c * normal.x + s * normal.z, normal.y, c * normal.z - s * normal.x);
          vUV = uv; vTint = tint;
          vLook = vec2(fract(look.y), distance(spot.xz, cameraPosition.xz));
          gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * vRel, 1.);
        }`,
      fragment: CUTOUT + VARIETY + `
        uniform sampler2D leafMap;
        uniform vec3 green;
        varying vec2 vUV;
        varying vec4 vTint;
        varying vec2 vLook;
        void main() {
          if (smoothstep(${NEAR - 12}., ${NEAR}., vLook.y) > grain()) discard;
          vec3 n = normalize(vNormal), p = worldPoint();
          if (vUV.x < -.5) {
            float bark = texture2D(noiseMap, vec2(p.x + p.z, p.y * .22) * .9).r;
            vec2 l = lightAt(p.xz);
            vec3 c = vTint.rgb * (.55 + bark) * 1.25;
            gl_FragColor = finish(c * (sunColor * max(0., dot(n, sunDir)) * l.x * castShadow(n, .5) + ambient(n) * l.y * .8), 1.);
            return;
          }
          vec4 t = texture2D(leafMap, vUV);
          // Cards seen edge-on would show as long flat blades: thin out their leaves.
          vec3 flat_ = normalize(cross(dFdx(vRel), dFdy(vRel)));
          float facing = smoothstep(.1, .42, abs(dot(flat_, normalize(vRel))));
          float a = coverage(leafMap, vUV, vec2(1536.), t.a * facing * smoothstep(1.2, 3.2, length(vRel)));
          if (a < CUT) discard;
          vec3 c = variety(t.rgb * green, vLook.x, 0.);
          float shadow = mix(1., castShadow(n * 6., .25), .8);
          gl_FragColor = finish(leaves(c, n, p.xz, shadow, vTint.a), a);
        }`,
    });
    const mesh = new T.Mesh(geometry, material);
    mesh.frustumCulled = false;
    mesh.renderOrder = 2;
    mesh.name = "trees-near";
    world.add(mesh);
    // Shadows are not redrawn on every frame, so they do not sway. With a low sun they
    // also come from trees that are still drawn as impostors.
    const shade = new T.InstancedBufferGeometry();
    for (const name in geometry.attributes) shade.setAttribute(name, geometry.attributes[name]);
    shade.setIndex(geometry.index);
    shade.instanceCount = 0;
    const caster = new T.Mesh(shade, new T.ShaderMaterial({
      uniforms: { ...own, time: { value: 0 } }, side: T.DoubleSide,
      vertexShader: TREE + `void main() { vUV = uv; gl_Position = projectionMatrix * viewMatrix * vec4(tree(), 1.); }`,
      fragmentShader: `uniform sampler2D leafMap; varying vec2 vUV;
        void main() { if (vUV.x > -.5 && texture2D(leafMap, vUV).a < .38) discard; gl_FragColor = vec4(1.); }`,
    }));
    caster.frustumCulled = false;
    light.casters.add(caster);
    return { kind: KINDS.indexOf(kind), geometry, shade, data, buffer, capacity };
  });

  const quad = [-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0];
  const farVertex = (views) => `
    attribute vec4 spot, look;
    uniform vec3 sizes[4], greens[4];
    varying vec2 vUV;
    varying vec3 vGreen;
    varying vec3 vCrown;
    varying vec3 vLook;
    void main() {
      int kind = int(look.y);
      vec3 size = sizes[kind];
      vGreen = greens[kind];
      vec3 to = cameraPosition - spot.xyz;
      vec2 f = normalize(to.xz);
      vec2 side = vec2(f.y, -f.x);
      float h = size.y * spot.w, w = size.x * spot.w * look.w;
      vec3 p = spot.xyz;
      p.xz += side * position.x * w;
      p.y += mix(-size.z * spot.w, h, position.y);
      float view = floor(mod((atan(f.x, f.y) - look.x) / 6.2831853 * ${views}. + .5, ${views}.));
      ${views === 8 ? "" : "view += look.z * 4.;"}
      vUV = vec2((view + .5 + position.x * .496) / 8., (1. - position.y * .998)${views === 8 ? " * .25 + float(kind) * .25" : ""});
      vCrown = vec3(side * position.x, position.y);
      vLook = vec3(fract(look.y), length(to.xz), spot.w);
      vNormal = vec3(f.x, 0., f.y);
      vRel = p - cameraPosition;
      // Pull impostors slightly forward so slopes do not cut their base.
      gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * vRel, 1.);
    }`;
  const farMaterial = (map, names, limits, views) => light.material({
    uniforms: { leafMap: { value: map }, 
      sizes: { value: [0, 1, 2, 3].map((i) => { const q = names[i] === "bush" ? { height: 2, half: 0.95 } : spec[names[i]]; return new T.Vector3(q.half, q.height, 0.15); }) },
      greens: { value: [0, 1, 2, 3].map((i) => new T.Vector3(...GREEN[names[i]])) },
    },
    alphaToCoverage: true, side: T.DoubleSide, vertex: farVertex(views),
    fragment: CUTOUT + VARIETY + `
      uniform sampler2D leafMap;
      varying vec3 vGreen;
      varying vec2 vUV;
      varying vec3 vCrown;
      varying vec3 vLook;
      void main() {
        float g = grain();
        ${limits[0] ? `if (smoothstep(${limits[0]}., ${limits[1]}., vLook.y) <= g) discard;` : ""}
        if (smoothstep(${limits[2]}., ${limits[3]}., vLook.y) > g) discard;
        vec4 t = texture2D(leafMap, vUV);
        float a = coverage(leafMap, vUV, vec2(2048., ${views === 8 ? 2048 : 512}.), t.a);
        if (a < CUT) discard;
        // Rounded crown: sideways, upwards and towards the viewer.
        float up = (vCrown.z - .55) * 2.;
        vec3 n = normalize(vec3(vCrown.x, up * .8, vCrown.y) + vNormal * sqrt(max(.05, 1. - dot(vCrown.xy, vCrown.xy))) * .8);
        vec3 p = worldPoint();
        float leaf = step(t.r * 1.02, t.g);
        vec3 c = mix(t.rgb, variety(t.rgb * vGreen, vLook.x, 0.), leaf);
        float open = mix(.55, 1., smoothstep(.1, .75, vCrown.z));
        gl_FragColor = finish(leaves(c, n, p.xz, mix(1., castShadow(n * 8., 0.), .5), open), a);
      }`,
  });
  const FAR_LIMIT = [NEAR - 12, NEAR, 950, 1150];
  const distant = farMaterial(maps["trees-far"], KINDS, FAR_LIMIT, 8);
  const shrubs = farMaterial(maps["bush-far"], ["bush", "bush", "bush", "bush"], [0, 0, 130, 190], 4);

  function billboard(data, material, cell, limit) {
    const g = new T.InstancedBufferGeometry();
    g.setAttribute("position", new T.Float32BufferAttribute(quad, 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    instances(g, data);
    g.instanceCount = data.length / FIELDS;
    let low = Infinity, high = -Infinity;
    for (let i = 1; i < data.length; i += FIELDS) {
      low = Math.min(low, data[i]);
      high = Math.max(high, data[i]);
    }
    g.boundingSphere = new T.Sphere(new T.Vector3(cell.x, (low + high) / 2 + 8, cell.z), Math.hypot(TILE * 0.72, (high - low) / 2 + 22));
    const mesh = new T.Mesh(g, material);
    mesh.matrixAutoUpdate = false;
    mesh.renderOrder = 6;
    mesh.name = material === shrubs ? "shrubs" : "trees-far";
    mesh.userData = { x: cell.x, z: cell.z, limit };
    world.add(mesh);
    return mesh;
  }

  // Only squares within reach of the road can ever be seen up close.
  const cells = new Map(), RADIUS = 1150;
  const { path } = land;
  for (let i = 0; i < path.n; i += 10) {
    const u = Math.floor(path.xs[i] / TILE), v = Math.floor(path.zs[i] / TILE), k = Math.ceil(RADIUS / TILE);
    for (let a = -k; a <= k; a++)
      for (let b = -k; b <= k; b++) {
        const x = (u + a + 0.5) * TILE, z = (v + b + 0.5) * TILE, id = (u + a) * 65536 + v + b;
        if (cells.has(id) || Math.hypot(x - path.xs[i], z - path.zs[i]) > RADIUS) continue;
        if (x < land.x0 || z < land.z0 || x > land.x0 + land.w || z > land.z0 + land.h) continue;
        cells.set(id, { x, z });
      }
  }
  const tiles = stream(tasks, {
    cells: [...cells.values()], radius: RADIUS,
    build(cell) {
      const { trees, all, shrubs: low } = plant(land, biome, cover, cell.x - TILE / 2, cell.z - TILE / 2);
      const meshes = [];
      if (all.length) meshes.push(billboard(all, distant, cell, 1330));
      if (low.length) meshes.push(billboard(low, shrubs, cell, 330));
      return { trees, meshes };
    },
    drop({ meshes }) {
      for (const m of meshes) {
        world.remove(m);
        m.geometry.dispose();
      }
    },
  });

  let last = null, lit = null;
  function refill(x, z, force) {
    const sun = light.uniforms.sunDir.value;
    if (!force && last && lit === sun.x && Math.hypot(last[0] - x, last[1] - z) < 6) return;
    last = [x, z];
    lit = sun.x;
    const flat = Math.hypot(sun.x, sun.z) || 1;
    const throwing = Math.min(60, 20 * flat / Math.max(0.05, sun.y)), sx = sun.x / flat, sz = sun.z / flat;
    const counts = near.map(() => 0), reach = NEAR + 9, limit = reach * reach;
    // First the trees drawn in detail, then those that only cast a shadow this far.
    for (const extra of [false, true]) {
      const range = TILE / 2 + reach + (extra ? throwing : 0);
      for (const [cell, item] of tiles.live) {
        if (Math.abs(cell.x - x) > range || Math.abs(cell.z - z) > range) continue;
        near.forEach((n, i) => {
          const data = item.trees[n.kind];
          for (let k = 0; k < data.length && counts[i] < n.capacity; k += FIELDS) {
            const dx = data[k] - x, dz = data[k + 2] - z, inside = dx * dx + dz * dz < limit;
            if (inside === extra) continue;
            if (extra) {
              const t = clamp(dx * sx + dz * sz, 0, throwing);
              if ((dx - t * sx) ** 2 + (dz - t * sz) ** 2 > limit) continue;
            }
            n.data.set(data.subarray(k, k + FIELDS), counts[i]++ * FIELDS);
          }
        });
      }
      if (!extra) near.forEach((n, i) => (n.geometry.instanceCount = counts[i]));
    }
    near.forEach((n, i) => {
      n.shade.instanceCount = counts[i];
      n.buffer.clearUpdateRanges();
      n.buffer.addUpdateRange(0, counts[i] * FIELDS);
      n.buffer.needsUpdate = true;
    });
  }
  return {
    tiles, refill, cover,
    // Impostor squares that end where the detailed trees begin cost nothing.
    cull(x, z) {
      for (const { meshes } of tiles.live.values())
        for (const m of meshes) m.visible = Math.hypot(m.userData.x - x, m.userData.z - z) < m.userData.limit;
    },
  };
}

export { TILE };
