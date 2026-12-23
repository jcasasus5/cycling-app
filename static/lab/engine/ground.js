// Valley, skyline, verge and asphalt.
import * as T from "../three/three.module.min.js";
import { RIDER_SHADE } from "./light.js";
import { FAR, LATERAL, clamp } from "./land.js?v=2";

// Layers of ground.webp. Each one stores detail around middle grey.
export const LAYER = { grass: 0, dry: 1, forest: 2, rock: 3, gravel: 4, asphalt: 5 };

const MEADOW = {
  alpine: { green: [0.088, 0.118, 0.034], dry: [0.215, 0.185, 0.09] },
  atlantic: { green: [0.07, 0.108, 0.03], dry: [0.155, 0.15, 0.066] },
  dry: { green: [0.115, 0.122, 0.05], dry: [0.27, 0.215, 0.115] },
};
const ROCK = { limestone: [0.37, 0.352, 0.32], granite: [0.29, 0.272, 0.245] };

// Sodium lights every 20 m along the vault of a tunnel.
export const LAMPS = `
vec3 lamps(float along, float x) {
  float d = abs(mod(along, 20.) - 10.);
  return vec3(2.3, 1.35, .55) * (.18 + exp(-d * d / 22.) * exp(-x * x / 18.));
}
`;

export const SOIL = `
uniform sampler2D orthoMap;
uniform highp sampler2DArray groundMap;
uniform vec3 greenColor, dryColor, rockColor;

vec3 detail(vec2 p, float layer) { return texture(groundMap, vec3(p, layer)).rgb; }

// The aerial photograph gives the hue of the place; the layers, what is underfoot.
vec3 soil(vec3 p, inout vec3 n, float dist, float edge, float masonry, out float canopy) {
  vec2 uv = landUV(p.xz);
  vec4 cover = texture2D(coverMap, uv);
  canopy = smoothstep(.04, .4, cover.r);
  // The road itself is printed on the photograph. Use its surroundings instead.
  vec3 wide = textureLod(orthoMap, uv, 5.).rgb;
  vec3 macro = mix(wide, texture2D(orthoMap, uv).rgb, smoothstep(9., 22., edge));
  macro = reflectance(macro);
  wide = reflectance(wide);
  float near = 1. - smoothstep(25., 420., dist), steep = 1. - n.y;
  // Sharper photograph and bare rock on the steepest slopes, where the layers fade out.
  float afar = smoothstep(120., 420., dist);
  macro = max(macro + (macro - wide) * .6 * afar, vec3(.012));
  macro = mix(macro, rockColor * .62 * (.7 + 1.2 * dot(macro, vec3(.33))), afar * smoothstep(.36, .62, steep) * .5);
  if (near <= 0.) return macro * mix(1., .82, canopy);
  vec4 patchy = texture2D(noiseMap, p.xz / 46.);
  vec4 broad = texture2D(noiseMap, p.xz / 310.);
  vec2 a = p.xz / 2.9, b = p.zx / 11.3;
  float stony = smoothstep(.2, .42, steep + (patchy.g - .5) * .28 + cover.b * .16);
  stony = max(stony, cover.b * smoothstep(.5, .75, patchy.b + cover.b * .3));
  float floorW = canopy * smoothstep(1.5, 7., edge);
  float dryness = smoothstep(.32, .68, broad.b * .55 + patchy.g * .45 + (macro.r - macro.g) * 3.2);
  vec3 field = mix(greenColor * detail(a, 0.) * detail(b, 0.), dryColor * detail(a, 1.) * detail(b, 1.), dryness) * 4.;
  vec3 litter = vec3(.115, .078, .045) * detail(a, 2.) * detail(b, 2.) * 4.;
  field = mix(field, mix(litter, field, .25), floorW * smoothstep(.25, .6, patchy.r * .5 + .45));
  if (stony > .01) {
    vec3 w = pow(abs(n), vec3(4.));
    w /= w.x + w.y + w.z;
    vec3 q = p / 3.4;
    vec3 face = detail(q.zy, 3.) * w.x + detail(q.xz, 3.) * w.y + detail(q.xy, 3.) * w.z;
    vec3 big = detail(q.zy * .37, 3.) * w.x + detail(q.xz * .37, 3.) * w.y + detail(q.xy * .37, 3.) * w.z;
    float relief_ = face.g * .6 + big.g * .4;
    face = rockColor * .8 * face * big * 4. * mix(vec3(1.), vec3(.9, .97, .84), patchy.g);
    // Grass holds on to ledges and cracks, with a crisp border.
    float hold = stony + (relief_ - .5) * 1.1 - (dot(field, vec3(1.6)) - .3) * .35;
    field = mix(field, face, smoothstep(.44, .53, hold));
  }
  // Loose gravel next to the asphalt.
  float shoulder = 1. - smoothstep(.12, .5, edge + (patchy.r - .5) * .9 + (texture2D(noiseMap, p.xz / 3.7).r - .5) * .5);
  field = mix(field, vec3(.27, .235, .19) * detail(a * 1.4, 4.) * 2., shoulder);
  // Low parts of the photograph keep their relative brightness.
  float tint = dot(macro, vec3(.3, .6, .1)) / max(.02, dot(wide, vec3(.3, .6, .1)));
  field *= mix(1., clamp(tint, .6, 1.5), .55);
  float grit = dot(detail(a, dryness > .5 ? 1. : 0.), vec3(.66));
  vec3 distant = macro * mix(1., grit * 1.05, near) * mix(1., .82, canopy);
  return mix(distant, field, near * mix(.62, .97, 1. - smoothstep(8., 90., dist)));
}
`;

function tileGeometry(cells) {
  const step = 32 / cells, list = [], index = [], id = new Map();
  const vertex = (x, y, skirt) => {
    const key = skirt * 1e6 + y * 1000 + x;
    if (!id.has(key)) {
      id.set(key, list.length / 3);
      list.push(x * step, y * step, skirt);
    }
    return id.get(key);
  };
  for (let y = 0; y < cells; y++)
    for (let x = 0; x < cells; x++) {
      // Same diagonal as sample_mesh() in scripts/paisaje.py.
      const a = vertex(x, y, 0), b = vertex(x + 1, y, 0), c = vertex(x, y + 1, 0), d = vertex(x + 1, y + 1, 0);
      index.push(a, d, b, a, c, d);
    }
  for (let i = 0; i < cells; i++)
    for (const [x0, y0, x1, y1] of [[i, 0, i + 1, 0], [i + 1, cells, i, cells], [0, i + 1, 0, i], [cells, i, cells, i + 1]]) {
      const a = vertex(x0, y0, 0), b = vertex(x1, y1, 0), c = vertex(x0, y0, 1), d = vertex(x1, y1, 1);
      index.push(a, b, c, b, d, c);
    }
  const g = new T.InstancedBufferGeometry();
  g.setAttribute("position", new T.Float32BufferAttribute(list, 3));
  g.setIndex(index);
  return g;
}

// The camera never leaves the road, so the detail of each tile is fixed beforehand.
export function valley(light, land, path, soil) {
  const { nx, ny, mesh } = land;
  const heights = new T.DataTexture(Float32Array.from(mesh, (v) => v / 10), nx, ny, T.RedFormat, T.FloatType);
  heights.needsUpdate = true;
  const slopes = new Uint8Array(nx * ny * 4);
  for (let j = 0, k = 0; j < ny; j++)
    for (let i = 0; i < nx; i++, k++) {
      const x = (mesh[k - (i > 0)] - mesh[k + (i < nx - 1)]) / 10 / land.cx / 2;
      const z = (mesh[k - (j > 0) * nx] - mesh[k + (j < ny - 1) * nx]) / 10 / land.cz / 2;
      const l = 1 / Math.hypot(x, 1, z);
      slopes[k * 4] = 127.5 + 127.5 * x * l;
      slopes[k * 4 + 1] = 127.5 + 127.5 * z * l;
      slopes[k * 4 + 3] = 255;
    }
  const normals = new T.DataTexture(slopes, nx, ny);
  normals.magFilter = T.LinearFilter;
  normals.minFilter = T.LinearMipmapLinearFilter;
  normals.generateMipmaps = true;
  normals.anisotropy = 4;
  normals.needsUpdate = true;

  const material = light.material({
    uniforms: {
      ...soil, heightMap: { value: heights }, normalMap: { value: normals },
      cell: { value: new T.Vector4(land.x0, land.z0, land.cx, land.cz) },
      grid: { value: new T.Vector2(nx, ny) },
    },
    vertex: `
      attribute vec2 tile;
      uniform highp sampler2D heightMap;
      uniform sampler2D coverMap;
      uniform vec4 cell;
      uniform vec2 grid;
      varying vec2 vUV;
      void main() {
        vec2 q = clamp(tile + position.xy, vec2(0.), grid - 1.);
        float h = texelFetch(heightMap, ivec2(q), 0).r;
        vUV = (q + .5) / grid;
        vec3 p = vec3(cell.x + (q.x + .5) * cell.z, h, cell.y + (q.y + .5) * cell.w);
        // Where trees are no longer drawn, the ground rises to the canopy.
        float d = distance(p.xz, cameraPosition.xz);
        p.y += textureLod(coverMap, vUV, 1.).r * 24. * smoothstep(850., 1150., d) - position.z * 22.;
        vRel = p - cameraPosition;
        vNormal = vec3(0., 1., 0.);
        gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * vRel, 1.);
      }`,
    fragment: SOIL + `
      uniform sampler2D normalMap;
      varying vec2 vUV;
      void main() {
        vec2 s = texture2D(normalMap, vUV).rg * 2. - 1.;
        vec3 n = vec3(s.x, sqrt(max(.02, 1. - dot(s, s))), s.y);
        vec3 p = worldPoint();
        float dist = length(vRel), canopy;
        vec3 c = soil(p, n, dist, 60., 0., canopy);
        vec2 l = lightAt(p.xz);
        float water = smoothstep(.75, .95, texture2D(coverMap, vUV).g) * (1. - smoothstep(0., .05, texture2D(coverMap, vUV).r));
        // Crowns seen from afar break the light into clumps.
        float clump = texture2D(noiseMap, p.xz / 58.).r;
        n = normalize(n + vec3(clump - .5, 0., texture2D(noiseMap, p.zx / 58.).r - .5) * canopy * smoothstep(300., 900., dist) * 1.3);
        float sun = max(0., dot(n, sunDir)) * l.x * castShadow(n, canopy * (1. - smoothstep(500., 900., dist)));
        vec3 lit = c * (sunColor * sun + ambient(n) * l.y);
        if (water > .01) {
          vec3 v = normalize(vRel);
          vec2 r = texture2D(noiseMap, p.xz / 19. + time * .008).rg + texture2D(noiseMap, p.zx / 31. - time * .006).rg - 1.;
          vec3 m = normalize(vec3(r.x * .1, 1., r.y * .1));
          vec3 e = reflect(v, m);
          vec3 sky = mix(haze, zenith, clamp(e.y * 1.4, 0., 1.)) * 1.35;
          float f = .04 + .96 * pow(1. - max(0., dot(m, -v)), 5.);
          vec3 w = mix(vec3(.012, .035, .04), sky, f) + sunColor * pow(max(0., dot(e, sunDir)), 260.) * l.x * 1.5;
          lit = mix(lit, w, water);
        }
        gl_FragColor = finish(lit, 1.);
      }`,
  });

  const levels = [32, 16, 8, 4].map((cells) => {
    const geometry = tileGeometry(cells), group = new T.Mesh(geometry, material);
    group.frustumCulled = false;
    return { group, tiles: [], cells };
  });
  const roads = [];
  for (let i = 0; i < path.n; i += 8) roads.push([path.xs[i], path.zs[i]]);
  for (let j = 0; j < ny - 1; j += 32)
    for (let i = 0; i < nx - 1; i += 32) {
      const x = land.x0 + (i + 16.5) * land.cx, z = land.z0 + (j + 16.5) * land.cz;
      let low = Infinity, high = -Infinity, near = Infinity;
      for (let b = j; b <= Math.min(ny - 1, j + 32); b += 2)
        for (let a = i; a <= Math.min(nx - 1, i + 32); a += 2) {
          const h = mesh[b * nx + a] / 10;
          low = Math.min(low, h);
          high = Math.max(high, h);
        }
      for (const [rx, rz] of roads) near = Math.min(near, (rx - x) ** 2 + (rz - z) ** 2);
      near = Math.sqrt(near);
      const level = near < 420 ? 0 : near < 1100 ? 1 : near < 2600 ? 2 : 3;
      const r = Math.hypot(16 * land.cx, 16 * land.cz, (high - low) / 2 + 24);
      levels[level].tiles.push({ i, j, sphere: new T.Sphere(new T.Vector3(x, (low + high) / 2, z), r) });
    }
  const root = new T.Group();
  for (const l of levels) {
    l.data = new T.InstancedBufferAttribute(new Float32Array(2 * Math.max(1, l.tiles.length)), 2);
    l.data.setUsage(T.DynamicDrawUsage);
    l.group.geometry.setAttribute("tile", l.data);
    root.add(l.group);
  }
  for (const l of levels) Object.assign(l.group, { renderOrder: 10, name: "valley" });
  function update(frustum) {
    for (const { group, tiles, data } of levels) {
      let n = 0;
      for (const t of tiles)
        if (frustum.intersectsSphere(t.sphere)) {
          data.array[n * 2] = t.i;
          data.array[n * 2 + 1] = t.j;
          n++;
        }
      group.geometry.instanceCount = n;
      group.visible = n > 0;
      data.clearUpdateRanges();
      data.addUpdateRange(0, n * 2);
      data.needsUpdate = true;
    }
  }
  return { root, update };
}

// Mountains beyond the detailed box, coloured with satellite imagery.
export function skyline(light, land, photo) {
  const [cols, rows] = FAR, margin = 0.12;
  const xs = new Float64Array(cols), zs = new Float64Array(rows);
  for (let i = 0; i < cols; i++)
    xs[i] = land.x0 + (-margin + (land.width + 2 * margin) * i / (cols - 1)) * 81200;
  for (let j = 0; j < rows; j++)
    zs[j] = land.z0 + (-margin + (land.height + 2 * margin) * j / (rows - 1)) * 111100;
  const inside = (i, j) => Math.min(xs[i] - land.x0, land.x0 + land.w - xs[i], zs[j] - land.z0, land.z0 + land.h - zs[j]);
  const y = (i, j) => {
    const d = inside(i, j);
    return land.ridge[j * cols + i] - (d > -150 ? 12 : 0) - clamp(d * 0.65, 0, 500);
  };
  const material = light.material({
    uniforms: { photoMap: { value: photo } },
    vertex: `
      varying vec2 vUV;
      void main() { vUV = uv; vNormal = normal; place(position); }`,
    fragment: `
      uniform sampler2D photoMap;
      varying vec2 vUV;
      void main() {
        vec3 n = normalize(vNormal);
        vec3 p = worldPoint();
        vec3 c = texture2D(photoMap, vUV).rgb;
        c = reflectance(c);
        c.r = min(c.r, c.g * 1.13);
        // Woods and rocks that the satellite cannot resolve.
        vec4 clumps = texture2D(noiseMap, p.xz / 230.), spots = texture2D(noiseMap, p.zx / 128.);
        float g = 1. + (clumps.g - .5) * .5 + (spots.r - .5) * 1.1 * (1. - smoothstep(1500., 9000., length(vRel)));
        n = normalize(n + vec3(clumps.r - .5, 0., spots.r - .5) * .5);
        vec2 l = lightAt(p.xz);
        gl_FragColor = finish(c * g * (sunColor * max(0., dot(n, sunDir)) * l.x + ambient(n)), 1.);
      }`,
  });
  const root = new T.Group(), size = 45;
  for (let v = 0; v < rows - 1; v += size)
    for (let u = 0; u < cols - 1; u += size) {
      const pos = [], normal = [], uv = [], index = [];
      const w = Math.min(size, cols - 1 - u), h = Math.min(size, rows - 1 - v);
      const cx = xs[u + (w >> 1)], cz = zs[v + (h >> 1)];
      for (let j = v; j <= v + h; j++)
        for (let i = u; i <= u + w; i++) {
          pos.push(xs[i] - cx, y(i, j), zs[j] - cz);
          const a = Math.max(0, i - 1), b = Math.min(cols - 1, i + 1), c = Math.max(0, j - 1), d = Math.min(rows - 1, j + 1);
          const r = land.ridge, n = new T.Vector3((r[j * cols + a] - r[j * cols + b]) / (xs[b] - xs[a]), 1,
            (r[c * cols + i] - r[d * cols + i]) / (zs[d] - zs[c])).normalize();
          normal.push(n.x, n.y, n.z);
          uv.push(i / (cols - 1), j / (rows - 1));
        }
      for (let j = 0; j < h; j++)
        for (let i = 0; i < w; i++) {
          if (Math.min(inside(u + i, v + j), inside(u + i + 1, v + j + 1), inside(u + i + 1, v + j), inside(u + i, v + j + 1)) > 330) continue;
          const k = j * (w + 1) + i;
          index.push(k, k + w + 2, k + 1, k, k + w + 1, k + w + 2);
        }
      if (!index.length) continue;
      const g = new T.BufferGeometry();
      g.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
      g.setAttribute("normal", new T.Float32BufferAttribute(normal, 3));
      g.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
      g.setIndex(index);
      const o = new T.Mesh(g, material);
      o.position.set(cx, 0, cz);
      o.renderOrder = 20;
      o.name = "skyline";
      root.add(o);
    }
  return root;
}

export function soilUniforms(biome, ortho, layers) {
  const m = MEADOW[biome.meadow] || MEADOW.alpine, c = (v) => ({ value: new T.Vector3(...v) });
  return {
    orthoMap: { value: ortho }, groundMap: { value: layers },
    greenColor: c(m.green), dryColor: c(m.dry), rockColor: c(ROCK[biome.rock] || ROCK.granite),
  };
}

export const CHUNK = 100;
const STEPS = 80, ACROSS = 25;

// Verge and asphalt share one grid: ten vertices on each side and five on the road.
// The road is higher in the middle, as real ones are to shed water.
const camber = (x, half) => 0.022 * half * (1 - (x / half) ** 2);
// Height of the asphalt as drawn, x metres right of the centre line: flat
// triangles between the vertices of ribbon().
export function surface(path, m, x) {
  const step = CHUNK / STEPS, s = Math.floor(m / step), p = [0, 0, 0];
  const height = (m) => {
    const half = path.half(m), f = Math.min(1.999, (2 * Math.min(Math.abs(x), half)) / half), i = Math.floor(f);
    return path.at(m, p)[1] + camber((i * half) / 2, half) * (1 - f + i) + camber(((i + 1) * half) / 2, half) * (f - i);
  };
  const a = height(s * step), t = m / step - s;
  return a + (height((s + 1) * step) - a) * t;
}

export function ribbon(land, path, start) {
  const n = (STEPS + 3) * ACROSS, xyz = new Float64Array(n * 3);
  const road = new Float32Array((STEPS + 1) * ACROSS * 4);
  const [ox, oy, oz] = path.at(start + CHUNK / 2), p = [0, 0, 0], r = [0, 0];
  for (let s = -1; s <= STEPS + 1; s++) {
    const m = start + s * CHUNK / STEPS, half = path.half(m), dark = path.dark(m);
    path.at(m, p);
    path.right(m, r);
    for (let c = 0; c < ACROSS; c++) {
      const side = c < 10 ? -1 : 1, k = c < 10 ? 9 - c : c - 15;
      let x, y, edge = 0;
      if (c >= 10 && c < 15) {
        x = half * (c - 12) / 2;
        y = camber(x, half);
      } else {
        edge = Math.min(LATERAL[k], land.reach(m, side));
        x = side * (half + edge);
        y = land.section(m, side, k);
      }
      const o = ((s + 1) * ACROSS + c) * 3;
      xyz[o] = p[0] + r[0] * x - ox;
      xyz[o + 1] = p[1] + y - oy;
      xyz[o + 2] = p[2] + r[1] * x - oz;
      if (s >= 0 && s <= STEPS) 
        // Darkness travels in the component that each surface does not need.
        road.set([m - start, x, c >= 10 && c < 15 ? -dark : edge, c >= 10 && c < 15 ? half : dark], (s * ACROSS + c) * 4);
    }
  }
  const count = (STEPS + 1) * ACROSS, position = new Float32Array(count * 3), normal = new Float32Array(count * 3);
  for (let s = 0; s <= STEPS; s++)
    for (let c = 0; c < ACROSS; c++) {
      const k = (s + 1) * ACROSS + c, o = (s * ACROSS + c) * 3;
      // The asphalt and the verge do not smooth into each other.
      const lo = c === 10 ? 10 : c === 15 ? 15 : Math.max(0, c - 1), hi = c === 9 ? 9 : c === 14 ? 14 : Math.min(ACROSS - 1, c + 1);
      const row = (s + 1) * ACROSS;
      let ax = 0, ay = 0, az = 0;
      ax = xyz[(row + hi) * 3] - xyz[(row + lo) * 3];
      ay = xyz[(row + hi) * 3 + 1] - xyz[(row + lo) * 3 + 1];
      az = xyz[(row + hi) * 3 + 2] - xyz[(row + lo) * 3 + 2];
      const u = (k + ACROSS) * 3, d = (k - ACROSS) * 3;
      const bx = xyz[u] - xyz[d], by = xyz[u + 1] - xyz[d + 1], bz = xyz[u + 2] - xyz[d + 2];
      let nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx;
      let l = Math.hypot(nx, ny, nz);
      if (l < 1e-5) [nx, ny, nz, l] = [0, 1, 0, 1];
      if (ny < 0) l = -l;
      normal[o] = nx / l;
      normal[o + 1] = ny / l;
      normal[o + 2] = nz / l;
      position[o] = xyz[k * 3];
      position[o + 1] = xyz[k * 3 + 1];
      position[o + 2] = xyz[k * 3 + 2];
    }
  return { position, normal, road, origin: [ox, oy, oz] };
}

function strip(columns) {
  const index = [];
  for (let s = 0; s < STEPS; s++)
    for (const c of columns) {
      const a = s * ACROSS + c, b = a + 1, d = a + ACROSS, e = d + 1;
      index.push(a, b, d, b, e, d);
    }
  return new T.BufferAttribute(new Uint16Array(index), 1);
}

export function roadway(light, land, path, soil, marks) {
  const asphalt = strip([10, 11, 12, 13]);
  const verge = strip([...Array(9).keys(), ...Array(9).keys()].map((c, i) => (i < 9 ? c : c + 15)));
  const vertex = `
    attribute vec4 road;
    varying vec4 vRoad;
    flat varying float vSeed;
    void main() {
      vRoad = road; vNormal = normal;
      vSeed = fract(dot(modelMatrix[3].xz, vec2(.0137, .0291)));
      place(position);
    }`;
  const roadMaterial = light.material({
    uniforms: {
      ...soil, start: { value: 0 }, centreLine: { value: marks.centre ? 1 : 0 }, edgeLine: { value: marks.edge ? 1 : 0 },
      ...light.rider.uniforms,
    },
    vertex,
    fragment: LAMPS + RIDER_SHADE + `
      uniform highp sampler2DArray groundMap;
      uniform float centreLine, edgeLine;
      varying vec4 vRoad;
      flat varying float vSeed;
      float line(float x, float at, float w) {
        float f = max(fwidth(x), .004);
        return clamp((w * .5 - abs(x - at)) / f + .5, 0., 1.) * min(1., w / f);
      }
      void main() {
        vec3 p = worldPoint();
        float d = vRoad.x, x = vRoad.y, half_ = vRoad.w, dist = length(vRel);
        vec4 fine = texture2D(noiseMap, p.xz / 7.);
        vec4 patchy = texture2D(noiseMap, p.xz / 37.);
        vec4 broad = texture2D(noiseMap, p.xz / 190.);
        vec3 grit = texture(groundMap, vec3(p.xz / 1.7, 5.)).rgb * 2.;
        vec3 worn = texture(groundMap, vec3(p.zx / 7.3, 5.)).rgb * 2.;
        float wheel = exp(-pow((abs(abs(x) - half_ * .5) - .72) / .3, 2.));
        // Older, greyer stretches alternate with darker resurfaced ones.
        float age = smoothstep(.35, .65, broad.b * .8 + patchy.b * .2);
        vec3 c = mix(vec3(.078, .08, .086), vec3(.148, .146, .142), age) * grit * worn;
        c *= 1. - .13 * wheel + (patchy.g - .5) * .22;
        // Rectangular repairs and sealed cracks.
        vec2 cellId = floor(vec2(d / 12.5, x / 2.));
        float pick = fract(sin(dot(cellId, vec2(41.3, 289.1)) + vSeed * 61.) * 43758.5);
        vec2 q = vec2(fract(d / 12.5) * 12.5, fract(x / 2.) * 2.);
        vec2 b = smoothstep(vec2(.0), vec2(.05), q - vec2(3.5, .15)) * smoothstep(vec2(.0), vec2(.05), vec2(3.5 + 7. * fract(pick * 7.), 1.85) - q);
        c = mix(c, vec3(.062) * grit, step(.965, pick) * b.x * b.y * .5);
        // One wavering crack along a wheel track and another across, only on some stretches.
        vec4 lot = fract(sin(vec4(cellId.x) * vec4(12.99, 78.23, 37.72, 93.98) + vSeed * vec4(47., 71., 29., 83.)) * 43758.5);
        float along = abs(x - (lot.x - .5) * half_ * 1.5 - (texture2D(noiseMap, vec2(q.x / 23. + lot.y, lot.x)).g - .5) * 1.1 - (fine.r - .5) * .16);
        float across = abs(q.x - 2. - 8. * lot.z - (texture2D(noiseMap, vec2(x / 17. + lot.w, lot.z)).g - .5) * 1.4 - (fine.r - .5) * .2);
        float px = dist * .0011 / max(.12, abs(vRel.y) / dist);
        float cracks = step(.45, lot.y) * smoothstep(0., 2.5, q.x) * (1. - smoothstep(9., 12.4, q.x)) * (1. - smoothstep(.012, .02 + dist * .0011, along)) * min(1., .02 / (dist * .0011));
        cracks = max(cracks, step(.5, lot.w) * smoothstep(.3, .42, texture2D(noiseMap, vec2(x / 9., lot.y)).r) * (1. - smoothstep(.012, .02 + px, across)) * min(1., .02 / px));
        c *= 1. - .5 * age * cracks;
        // Dust and crumbling edges.
        float rim = half_ - abs(x);
        c = mix(c, vec3(.24, .21, .17) * grit, (1. - smoothstep(0., .34, rim + (fine.r - .5) * .4)) * .8);
        float paint = 0.;
        float dash = smoothstep(0., .06, d - 12.5 * floor(d / 12.5)) * (1. - smoothstep(4.5, 4.56, mod(d, 12.5)));
        paint = max(paint, centreLine * line(x, 0., .11) * dash);
        paint = max(paint, edgeLine * line(abs(x), half_ - .26, .1));
        paint *= smoothstep(.16, .42, fine.r * .6 + fine.g * .4 + .12);
        c = mix(c, vec3(.62, .61, .56) * (.8 + .2 * grit), paint * .9);
        vec3 n = normalize(vNormal);
        vec2 l = lightAt(p.xz);
        float canopy = smoothstep(.04, .4, texture2D(coverMap, landUV(p.xz)).r) * .6;
        float shade = castShadow(n, canopy) * riderShade(n);
        float dark = -vRoad.z;
        l *= vec2(1. - smoothstep(.0, .12, dark), 1. - .93 * dark);
        vec3 v = normalize(vRel), h = normalize(sunDir - v);
        float sun = max(0., dot(n, sunDir)) * l.x * shade;
        float gloss = pow(max(0., dot(n, h)), 42.) * .32 * (1. - age * .5) * grit.r;
        float sheen = pow(1. - max(0., dot(n, -v)), 5.) * .22;
        vec3 lamp = lamps(d, x) * smoothstep(.45, .8, dark);
        vec3 lit = c * (sunColor * sun + ambient(n) * l.y + lamp) + sunColor * gloss * sun + haze * sheen * l.y;
        gl_FragColor = finish(lit, 1.);
      }`,
  });
  const vergeMaterial = light.material({
    uniforms: { ...soil, ...light.rider.uniforms }, vertex, side: T.DoubleSide,
    fragment: SOIL + LAMPS + RIDER_SHADE + `
      varying vec4 vRoad;
      void main() {
        vec3 n = normalize(vNormal), p = worldPoint();
        float canopy;
        vec3 c = soil(p, n, length(vRel), vRoad.z, 0., canopy);
        vec2 l = lightAt(p.xz);
        float bump = texture2D(noiseMap, p.xz / 3.1).r - .5, bump2 = texture2D(noiseMap, p.zx / 3.1).r - .5;
        n = normalize(n + vec3(bump, 0., bump2) * .5 * (1. - smoothstep(20., 90., length(vRel))));
        l *= vec2(1. - smoothstep(.0, .12, vRoad.w), 1. - .93 * vRoad.w);
        float sun = max(0., dot(n, sunDir)) * l.x * castShadow(n, canopy) * riderShade(n);
        gl_FragColor = finish(c * (sunColor * sun + ambient(n) * l.y + lamps(vRoad.x, vRoad.y) * smoothstep(.45, .8, vRoad.w)), 1.);
      }`,
  });
  // One chunk of 100 m.
  return function chunk(start) {
    const { position, normal, road, origin } = ribbon(land, path, start);
    const attributes = {
      position: new T.BufferAttribute(position, 3), normal: new T.BufferAttribute(normal, 3), road: new T.BufferAttribute(road, 4),
    };
    const group = new T.Group();
    group.position.set(...origin);
    for (const [index, material, order] of [[asphalt, roadMaterial, 4], [verge, vergeMaterial, 5]]) {
      const g = new T.BufferGeometry();
      for (const name in attributes) g.setAttribute(name, attributes[name]);
      g.setIndex(index);
      const o = new T.Mesh(g, material);
      o.renderOrder = order;
      o.name = "road";
      group.add(o);
    }
    return group;
  };
}
