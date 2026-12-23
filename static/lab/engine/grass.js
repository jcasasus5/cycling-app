// Grass and flowers along the verge, as real blades moved by the wind.
import * as T from "../three/three.module.min.js";
import { LATERAL, clamp, mix } from "./land.js?v=2";
import { hash } from "./flora.js";
import { stream } from "./stream.js";

const PATCH = 20;

function tuft(blades) {
  const position = [], index = [], lean = [];
  for (let i = 0; i < blades; i++) {
    const a = i * 2.4 + hash(i, 1) * 0.8, d = 0.02 + 0.15 * hash(i, 2), h = 0.55 + 0.45 * hash(i, 3);
    const x = d * Math.cos(a), z = d * Math.sin(a), w = 0.0075 + 0.005 * hash(i, 4), out = 0.12 + 0.3 * hash(i, 5);
    const t = a + 1.57 + hash(i, 6), k = position.length / 3;
    const sx = Math.cos(t) * w, sz = Math.sin(t) * w, dx = Math.cos(a) * out, dz = Math.sin(a) * out;
    position.push(x - sx, 0, z - sz, x + sx, 0, z + sz,
      x + dx * 0.35 - sx * 0.75, h * 0.6, z + dz * 0.35 - sz * 0.75, x + dx * 0.35 + sx * 0.75, h * 0.6, z + dz * 0.35 + sz * 0.75,
      x + dx, h, z + dz);
    const v = hash(i, 7);
    lean.push(v, v, v, v, v);
    index.push(k, k + 1, k + 3, k, k + 3, k + 2, k + 2, k + 3, k + 4);
  }
  return { position: new T.Float32BufferAttribute(position, 3), blade: new T.Float32BufferAttribute(lean, 1), index };
}

export function meadow(light, land, path, soil, cover, tasks, world) {
  const shape = tuft(8), reachFar = { value: 48 };
  const material = light.material({
    uniforms: { greenColor: soil.greenColor, dryColor: soil.dryColor, orthoMap: soil.orthoMap, reachFar },
    side: T.DoubleSide,
    vertex: `
      attribute vec4 spot;
      attribute vec3 look;
      attribute vec2 bank;
      attribute float blade;
      uniform sampler2D noiseMap, orthoMap;
      uniform vec4 landBox;
      uniform vec3 greenColor, dryColor, sunDir;
      uniform float time, reachFar;
      varying vec3 vColor;
      varying float vTall;
      void main() {
        vec3 to = spot.xyz - cameraPosition;
        float d = length(to.xz);
        // Tufts sink into the ground at the edge of the drawn area.
        float reach = reachFar * (1. - .78 * look.z);
        float grow = 1. - smoothstep(reach * .72, reach, d);
        float c = cos(look.x), s = sin(look.x);
        vec3 p = vec3(c * position.x + s * position.z, position.y, c * position.z - s * position.x);
        p.xz *= .7 + spot.w * 1.1;
        p.y *= spot.w * grow;
        float h = position.y * spot.w;
        float gust = sin(time * 1.7 + spot.x * .35 + spot.z * .22) * .5 + sin(time * 3.1 + spot.x * 1.1) * .25;
        p.xz += vec2(.8, .45) * gust * h * h * .75;
        vTall = position.y;
        vRel = p + to;
        // Lit like the ground it grows on, so that it does not stand out against it.
        vNormal = normalize(vec3(bank.x, 1., bank.y) + vec3(p.x, 0., p.z) * .5);
        vec4 patchy = textureLod(noiseMap, spot.xz / 46., 0.), broad = textureLod(noiseMap, spot.xz / 310., 0.);
        vec3 macro = textureLod(orthoMap, (spot.xz - landBox.xy) * landBox.zw, 5.).rgb;
        float dry = smoothstep(.32, .68, broad.b * .55 + patchy.g * .45 + (macro.r * 1.04 - macro.g) * 2.5 + (look.y - .5) * .3);
        vec3 base = mix(greenColor, dryColor, clamp(dry + (blade - .5) * .5, 0., 1.));
        vColor = base * mix(.85, 1.3, blade);
        float flower = step(.965, fract(look.y * 13.)) * step(.75, position.y) * step(.5, blade);
        vec3 petal = look.y < .45 ? vec3(.75, .55, .03) : look.y < .8 ? vec3(.8, .8, .74) : vec3(.4, .12, .5);
        vColor = mix(vColor, petal, flower);
        gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * vRel, 1.);
      }`,
    fragment: `
      varying vec3 vColor;
      varying float vTall;
      void main() {
        vec3 n = normalize(vNormal), p = worldPoint();
        vec2 l = lightAt(p.xz);
        float canopy = smoothstep(.04, .4, texture2D(coverMap, landUV(p.xz)).r);
        float root = mix(.78, 1.15, smoothstep(0., .8, vTall));
        float through = pow(max(0., dot(normalize(vRel), sunDir)), 4.) * .7 * vTall;
        vec3 direct = sunColor * l.x * castShadow(n, canopy) * (max(0., dot(n, sunDir)) + through);
        gl_FragColor = finish(vColor * root * (direct + ambient(n) * l.y), 1.);
      }`,
  });
  const cells = [];
  for (let start = 0; start < path.end; start += PATCH) {
    const [x, , z] = path.at(start + PATCH / 2);
    cells.push({ start, x, z });
  }
  const { data, width, height } = cover;
  const p = [0, 0, 0], r = [0, 0];
  function build(cell) {
    const out = [];
    let low = Infinity, high = -Infinity;
    // Tufts come in random order, so drawing fewer of them thins out the patch evenly.
    const wide = 10, count = 1900;
    for (let i = 0; i < count; i++)
      for (const side of [-1, 1]) {
        const s = i * 2 + (side > 0), a = hash(cell.start, s, 41), b = hash(cell.start, s, 42), pick = hash(cell.start, s, 43);
        const m = cell.start + a * PATCH, row = path.row(m), edge = 0.16 + wide * b ** 1.6;
        if (row[1] || edge > land.reach(m, side)) continue;
        if (row[12] && edge < 1.8) continue;
        if (row[side < 0 ? 3 : 8] === 2 && edge < 1.4) continue;
        path.at(m, p);
        path.right(m, r);
        const x = p[0] + side * r[0] * (path.half(m) + edge), z = p[2] + side * r[1] * (path.half(m) + edge);
        const u = Math.floor((x - land.x0) / land.w * width), v = Math.floor((z - land.z0) / land.h * height);
        const k = (clamp(v, 0, height - 1) * width + clamp(u, 0, width - 1)) * 4, shade = Math.min(1, data[k] / 60);
        if (pick < shade * 0.72 || (edge < 0.9 && pick > 0.15 + edge * 0.8)) continue;
        let c = 0;
        while (c < 8 && LATERAL[c + 1] < edge) c++;
        const h0 = land.section(m, side, c), h1 = land.section(m, side, c + 1), slope = (h1 - h0) / (LATERAL[c + 1] - LATERAL[c]);
        if (Math.abs(slope) > 0.72 + 0.3 * pick) continue;
        const y = p[1] + mix(h0, h1, (edge - LATERAL[c]) / (LATERAL[c + 1] - LATERAL[c]));
        const clump = 0.5 + 0.5 * Math.sin(x * 0.31 + 1.7 * Math.sin(z * 0.23));
        const tall = (0.07 + 0.17 * clump * clamp(edge / 2.2, 0.25, 1)) * (0.65 + 0.7 * hash(cell.start, s, 44));
        out.push(x, y - 0.02, z, tall, a * 251, hash(cell.start, s, 45), i / count, -side * r[0] * slope, -side * r[1] * slope);
        low = Math.min(low, y);
        high = Math.max(high, y);
      }
    if (!out.length) return null;
    const g = new T.InstancedBufferGeometry();
    g.setAttribute("position", shape.position);
    g.setAttribute("blade", shape.blade);
    g.setIndex(shape.index);
    const buffer = new T.InstancedInterleavedBuffer(new Float32Array(out), 9);
    g.setAttribute("spot", new T.InterleavedBufferAttribute(buffer, 4, 0));
    g.setAttribute("look", new T.InterleavedBufferAttribute(buffer, 3, 4));
    g.setAttribute("bank", new T.InterleavedBufferAttribute(buffer, 2, 7));
    g.instanceCount = out.length / 9;
    g.boundingSphere = new T.Sphere(new T.Vector3(cell.x, (low + high) / 2, cell.z), 19 + (high - low) / 2);
    const mesh = new T.Mesh(g, material);
    mesh.matrixAutoUpdate = false;
    mesh.renderOrder = 3;
    mesh.name = "grass";
    mesh.userData.total = g.instanceCount;
    world.add(mesh);
    return mesh;
  }
  const patches = stream(tasks, {
    cells, radius: 60, build,
    drop(mesh) {
      if (!mesh) return;
      world.remove(mesh);
      // Shared by every patch.
      for (const name of ["position", "blade"]) mesh.geometry.deleteAttribute(name);
      mesh.geometry.dispose();
    },
  });
  // How many tufts of each patch can still be seen from here.
  patches.thin = (camera, amount) => {
    reachFar.value = 48 * amount;
    for (const [cell, mesh] of patches.live) {
      if (!mesh) continue;
      const d = Math.max(0, Math.hypot(cell.x - camera.x, cell.z - camera.z) - 16);
      const share = clamp((1 - d / reachFar.value) / 0.78, 0, 1);
      mesh.visible = share > 0;
      mesh.geometry.instanceCount = Math.ceil(mesh.userData.total * share);
    }
  };
  return patches;
}
