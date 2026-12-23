// 3D recreation of a mountain road: loads the landscape and draws each frame.
import * as T from "./three/three.module.min.js";
import { cyclists } from "./rider.js?v=2";
import { loadBody } from "./body.js?v=1";
import { peloton } from "./ghosts.js?v=2";
import { recordedStance } from "./stance.js?v=1";
import { RIDER_LINE } from "./ghost-track.js?v=2";
import { bitmap, lighting, photo, pixels } from "./engine/light.js";
import { land as loadLand, route as makeRoute } from "./engine/land.js?v=2";
import { CHUNK, roadway, skyline, soilUniforms, surface, valley } from "./engine/ground.js?v=2";
import { forest } from "./engine/flora.js";
import { meadow } from "./engine/grass.js";
import { roadside, signAtlas, structureMaterial } from "./engine/build.js?v=2";
import { houses } from "./engine/town.js";
import { governor } from "./engine/quality.js";
import { scheduler, stream } from "./engine/stream.js";

const up = new T.Vector3(0, 1, 0);
export const LOST = "El sistema ha retirado el contexto gráfico";
const FRAMES = [0x22272d, 0x7d1f2a, 0x24406b, 0xc9cbc6, 0x2d2a3a];
const URGENT = 290; // Metres of scenery that cannot wait after a jump.

// Keep the horizon nearly level. Following the full road pitch would
// project a straight descent and a climb onto the same part of the screen.
export function followRoad(camera, position, direction, slope) {
  const heading = direction.clone().setY(0).normalize();
  const descent = T.MathUtils.smoothstep(-slope, 0, 0.075);
  const distance = 5.15 + 0.85 * descent + 0.45 * T.MathUtils.smoothstep(slope, 0.08, 0.22);
  const height = 1.65 + 0.32 * descent;
  camera.position.copy(position).addScaledVector(heading, -distance)
    .addScaledVector(up, height);
  // A small pitch correction keeps the road visible on very steep ramps.
  const pitch = -0.086 + 0.18 * Math.atan(slope);
  camera.lookAt(camera.position.clone().add(heading)
    .addScaledVector(up, Math.tan(pitch)));
}

// Stacked square layers become a texture array.
function layered(image) {
  const size = image.width, count = image.height / size;
  const canvas = new OffscreenCanvas(size, image.height);
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(image, 0, 0);
  const tex = new T.DataArrayTexture(new Uint8Array(ctx.getImageData(0, 0, size, image.height).data.buffer), size, size, count);
  tex.wrapS = tex.wrapT = T.RepeatWrapping;
  tex.magFilter = T.LinearFilter;
  tex.minFilter = T.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  image.close();
  return tex;
}

export async function scene(host, points, climb, weather) {
  const base = "/static/lab/", assets = base + "assets/", id = climb.id;
  const renderer = new T.WebGLRenderer({ antialias: true, alpha: false, powerPreference: "high-performance" });
  renderer.outputColorSpace = T.LinearSRGBColorSpace; // Every material encodes its own output.
  host.append(renderer.domElement);
  const light = lighting(renderer, assets);
  const [data, ortho, layers, shade, cover, horizon, body] = await Promise.all([
    fetch(base + id + "-scene.json").then((r) => r.json()),
    bitmap(assets + (id === "angliru" ? "angliru-pnoa" : id + "-ortho") + ".jpg"),
    bitmap(assets + "ground.webp"),
    bitmap(assets + id + "-light.webp"),
    bitmap(assets + id + "-cover.webp"),
    bitmap(assets + id + "-horizon.jpg"),
    loadBody(assets),
    light.mood(weather?.value),
  ]);
  if (data.rows.length !== points.length) throw Error("Datos incompletos");
  const path = makeRoute(points, data.rows);
  const land = await loadLand(base, id, path, data);
  const { uniforms } = light;
  uniforms.landBox.value.set(land.x0, land.z0, 1 / land.w, 1 / land.h);
  uniforms.lightMap.value = photo(shade, { srgb: false });
  uniforms.coverMap.value = photo(cover, { srgb: false });
  const soil = soilUniforms(data.biome, photo(ortho, { anisotropy: 8 }), layered(layers));

  const world = new T.Scene();
  world.matrixWorldAutoUpdate = true;
  const camera = new T.PerspectiveCamera(47, 1, 0.4, 40000);
  const slopes = valley(light, land, path, soil);
  world.add(slopes.root, skyline(light, land, photo(horizon)), light.dome);

  const tasks = scheduler();
  const roadChunk = roadway(light, land, path, soil, { centre: !!climb.fr || id === "navacerrada", edge: true });
  const cells = [];
  for (let start = -CHUNK; start < path.end + CHUNK; start += CHUNK) {
    const [x, , z] = path.at(start + CHUNK / 2);
    cells.push({ start, x, z });
  }
  const woods = await forest(light, land, data.biome, cover, base, tasks, world);
  const atlas = signAtlas(path, climb, data.signs);
  const structures = structureMaterial(light, soil.groundMap.value, atlas.map);
  const depth = new T.MeshBasicMaterial({ side: T.DoubleSide });
  // Adds a finished structure to the scene and to the shadow pass.
  function place(b, group) {
    const geometry = b.geometry();
    if (!geometry) return;
    geometry.computeBoundingSphere();
    for (const [parent, material] of [[group, structures], [light.casters, depth]]) {
      const mesh = new T.Mesh(geometry, material);
      if (parent !== group) mesh.position.set(...b.origin);
      mesh.name = "structures";
      parent.add(mesh);
      if (parent !== group) group.userData.caster = mesh;
    }
  }
  function remove(group) {
    world.remove(group);
    if (group.userData.caster) light.casters.remove(group.userData.caster);
    for (const o of group.children) {
      // Stretches of road share their index, which has to outlive them.
      if (o.name === "road") o.geometry.setIndex(null);
      o.geometry.dispose();
    }
  }
  const town = houses(land, path, data.buildings, !!climb.fr);
  const grass = meadow(light, land, path, soil, woods.cover, tasks, world);
  const streams = [
    woods.tiles,
    grass,
    stream(tasks, {
      cells: town.cells, radius: 2200, drop: remove,
      build(cell) {
        const b = town.build(cell), group = new T.Group();
        group.position.set(...b.origin);
        place(b, group);
        world.add(group);
        return group;
      },
    }),
    stream(tasks, {
      cells, radius: 900,
      build(cell) {
        const group = roadChunk(cell.start);
        place(roadside(land, path, data, climb, atlas, cell.start, CHUNK), group);
        world.add(group);
        return group;
      },
      drop: remove,
    }),
  ];

  const group = new T.Group();
  world.add(group);
  const riders = cyclists(light, body);
  const animate = riders.join(group);
  const focus = new T.Vector3();
  const frustum = new T.Frustum(), matrix = new T.Matrix4();
  const a = [0, 0, 0], b = [0, 0, 0], r = [0, 0];
  let width, height, built = Infinity, rush = true, last = 0, scale = 1, lush = 1, resized = true;
  const quality = governor((resolution, plants) => {
    scale = resolution;
    lush = plants;
    resized = true;
  });
  const lit = pixels(shade);
  // The eye opens in the shade of a mountain and inside tunnels.
  function brightness(x, z, m) {
    const u = T.MathUtils.clamp(Math.floor((x - land.x0) / land.w * lit.width), 0, lit.width - 1);
    const v = T.MathUtils.clamp(Math.floor((z - land.z0) / land.h * lit.height), 0, lit.height - 1), k = (v * lit.width + u) * 4;
    return 1 + 0.42 * (1 - light.sunlit(lit.data.subarray(k, k + 2))) + 0.9 * path.dark(m);
  }

  // Stands a rider on the road, x metres to the right of the centre line, with
  // both wheels on the asphalt.
  function stand(o, m, x) {
    path.at(m, a);
    path.right(m, r);
    const front = surface(path, m + 0.51, x), rear = surface(path, m - 0.5, x);
    const at = new T.Vector3(a[0] + r[0] * x, rear + (front - rear) * 0.495, a[2] + r[1] * x), yaw = Math.atan2(-r[1], r[0]);
    path.at(m + 6, a);
    path.at(m - 6, b);
    // Average over 12 m so the pose and camera ease through grade changes.
    const ahead = new T.Vector3(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    path.right(m - 2, a);
    path.right(m + 2, b);
    const bend = a[1] * b[0] - a[0] * b[1];
    o.position.copy(at);
    o.rotation.set(Math.atan((front - rear) / 1.01), yaw, o.rotation.z, "YXZ");
    return { p: at, look: ahead, slope: ahead.y / 12, bend };
  }
  const rivals = peloton(world, {
    half: path.half,
    place: stand,
    join(ghost) {
      const rider = new T.Group(), stance = recordedStance(ghost.track, path.slope);
      const move = riders.join(rider, {
        kit: { helmet: ghost.kit.accent, frame: FRAMES[ghost.place % FRAMES.length], ...ghost.kit, number: ghost.place }, seed: ghost.place, shadow: "crowd",
      });
      return {
        group: rider, fade: move.fade, dispose: move.dispose,
        animate: (clock, m, slope, bend, dt) => move(ghost.track.phase(clock), m, slope, { dt, bend, ...stance(clock) }),
      };
    },
    tagColorSpace: T.NoColorSpace, // The canvas receives colours already encoded.
  });

  // others: the ghosts to draw and the clock they ride on, { ghosts, clock }.
  // effort: whether the rider stands on the pedals and how hard they push, { stand, effort }.
  // Returns whether there is scenery left to build, and so more frames to draw.
  function draw(m, phase, others, effort) {
    if (renderer.getContext().isContextLost()) throw Error(LOST);
    const now = performance.now(), dt = Math.min(0.25, (now - last) / 1000);
    last = now;
    quality.tick(now);
    if (resized || width !== host.clientWidth || height !== host.clientHeight) {
      width = host.clientWidth;
      height = host.clientHeight;
      resized = false;
      // Sharp on small windows, without exceeding what a laptop can fill.
      const area = Math.max(1, width * height);
      const full = Math.min(2, devicePixelRatio, Math.max(Math.min(1, Math.sqrt(3.7e6 / area)), Math.sqrt(2.9e6 / area)));
      renderer.setPixelRatio(full * scale);
      renderer.setSize(width, height, false);
      camera.aspect = width / Math.max(1, height);
      camera.updateProjectionMatrix();
    }
    light.mood(weather?.value);
    const changing = light.changing;
    // There is no road to draw beyond the finish.
    m = T.MathUtils.clamp(m, 0, path.end);
    const { p, look, slope, bend } = stand(group, m, path.half(m) * RIDER_LINE);
    animate(phase, m, slope, { dt, bend, ...effort });
    followRoad(camera, p, look, slope);
    camera.updateMatrixWorld();

    const jump = Math.abs(m - built) > 300 || built === Infinity;
    if (jump || Math.abs(m - built) > 10) {
      for (const s of streams) s.update(p.x, p.z);
      tasks.sort();
      built = m;
      if (jump) rush = true;
    }
    // After a jump the surroundings come first and the rest follows in the next frames.
    const left = tasks.run(rush ? 9 : 1.5, jump ? URGENT : 0);
    if (!left) rush = false;
    woods.cull(p.x, p.z);
    woods.refill(p.x, p.z, jump);
    uniforms.time.value = now / 1000;
    const eye = brightness(p.x, p.z, m);
    uniforms.adapt.value += (eye - uniforms.adapt.value) * (jump ? 1 : 1 - Math.exp(-dt / 0.7));
    frustum.setFromProjectionMatrix(matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    slopes.update(frustum);
    grass.thin(camera.position, lush);
    const missing = rivals(camera, m, others, dt);
    look.setY(0).normalize();
    // Most of the shadow map lies ahead, where the camera looks.
    light.shadows(focus.copy(p).addScaledVector(look, 34), camera, jump);
    light.contact(focus.copy(p).setY(p.y + 0.8), camera);
    light.company(focus.copy(p).addScaledVector(look, 20), camera);

    renderer.render(world, camera);
    return left > 0 || changing || missing || Math.abs(eye - uniforms.adapt.value) > 0.01;
  }
  draw.dispose = () => {
    tasks.clear();
    for (const s of streams) s.clear();
    animate.dispose();
    riders.dispose();
    light.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
    renderer.domElement.remove();
  };
  return draw;
}
