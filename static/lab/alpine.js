import { contactOffset } from "./framing.js";
import * as T from "./three/three.module.min.js";
import { rider } from "./rider.js";
const V = (...a) => new T.Vector3(...a),
  up = V(0, 1, 0);
const rand = (i) => Math.abs(Math.sin(i * 17.413) * 4327.91) % 1;
// One reusable transparent canopy, drawn in layers from shaded to sunlit.
function canopy() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 512;
  const ctx = canvas.getContext("2d");
  let seed = 1;
  const random = () => rand(seed++);
  for (let cluster = 0; cluster < 180; cluster++) {
    const a = random() * Math.PI * 2,
      r = Math.sqrt(random()) * 204;
    const x = 256 + r * Math.cos(a),
      y = 256 + r * Math.sin(a);
    const tone = 42 + random() * 34 + (1 - y / 512) * 22;
    for (let i = 0; i < 200; i++) {
      const angle = random() * Math.PI * 2,
        radius = Math.sqrt(random()) * 43;
      const dx = Math.cos(angle) * radius,
        dy = Math.sin(angle) * radius;
      ctx.fillStyle = "hsl(80 12% " + (tone - dy * 0.48 + random() * 12) + "%)";
      ctx.beginPath();
      ctx.ellipse(
        x + dx,
        y + dy,
        3 + random() * 5,
        2 + random() * 2,
        angle,
        0,
        Math.PI * 2,
      );
      ctx.fill();
    }
  }
  const tex = new T.CanvasTexture(canvas);
  tex.colorSpace = T.SRGBColorSpace;
  return tex;
}

async function landscape(world, points) {
  const loader = new T.TextureLoader();
  const [grass, asphalt, sky, buffer] = await Promise.all([
    ...["aerial_grass_rock", "aerial_asphalt_01", "sky"].map((name) =>
      loader.loadAsync("assets/" + name + ".jpg"),
    ),
    fetch("assets/terrain.bin").then((r) => r.arrayBuffer()),
  ]);
  for (const tex of [grass, asphalt, sky]) {
    tex.colorSpace = T.SRGBColorSpace;
    tex.wrapS = tex.wrapT = T.RepeatWrapping;
    tex.anisotropy = 4;
  }
  sky.mapping = T.EquirectangularReflectionMapping;
  world.background = sky;
  world.fog = new T.FogExp2(0xc3d7de, 0.0017);
  const project = (x, y, z) =>
    V((x - points[0][0]) * 81200, z, (points[0][1] - y) * 111100);
  const route = points.map((p) => project(...p));
  function at(m) {
    const i = T.MathUtils.clamp(Math.floor(m / 5), 0, route.length - 2);
    return route[i].clone().lerp(route[i + 1], m / 5 - i);
  }
  const forward = (m) =>
    at(m + 5)
      .sub(at(m - 5))
      .normalize();
  function surface(vertices, uv, indices, options) {
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.Float32BufferAttribute(vertices, 3));
    g.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
    g.setIndex(indices);
    g.computeVertexNormals();
    const o = new T.Mesh(
      g,
      new T.MeshStandardMaterial({ side: T.DoubleSide, ...options }),
    );
    world.add(o);
    o.receiveShadow = true;
  }
  const heights = new Int16Array(buffer);
  if (heights.length !== 888 * 555) throw Error("Falta relieve");
  const positions = [],
    uv = [],
    faces = [];
  for (let j = 0; j < 555; j += 2)
    for (let i = 0; i < 888; i += 2) {
      const p = project(
        -5.96 + ((2 * i + 0.5) * 0.08) / 1776,
        43.26 - ((2 * j + 0.5) * 0.05) / 1110,
        heights[j * 888 + i] / 10,
      );
      const k = positions.length / 3;
      positions.push(...p);
      uv.push(p.x / 42, p.z / 42);
      if (j && i) faces.push(k - 445, k - 1, k, k - 445, k, k - 444);
    }
  surface(positions, uv, faces, { map: grass, color: 0xbac590 });
  // Extend and taper the verge into the sampled terrain.
  for (const [a, b, map, color, height] of [
    [-8, -2.85, grass, 0xc0c787, 0],
    [2.85, 8, grass, 0xc0c787, 0],
    [-2.85, 2.85, asphalt, 0xb4b3b0, 0],
    [-2.7, -2.62, null, 0xeee7d2, 0.018],
    [2.62, 2.7, null, 0xeee7d2, 0.018],
  ]) {
    const pos = [],
      uv = [],
      tri = [];
    for (let d = -15; d <= route.length * 5 + 25; d += 2.5) {
      const right = forward(d).cross(up).normalize(),
        k = pos.length / 3;
      for (const x of [a, b]) {
        const p = at(d).addScaledVector(right, x);
        pos.push(p.x, p.y + height - (Math.abs(x) > 4 ? 1.55 : 0), p.z);
        uv.push(x / 5, d / 5);
      }
      if (k) tri.push(k - 2, k - 1, k, k - 1, k + 1, k);
    }
    surface(pos, uv, tri, { map, color });
  }
  const obj = new T.Object3D();
  function batch(geometry, items, options = {}) {
    const mesh = new T.InstancedMesh(
      geometry,
      new T.MeshStandardMaterial({ roughness: 1, ...options }),
      items.length,
    );
    items.forEach(([p, x, y, z, c], i) => {
      obj.position.copy(p);
      obj.scale.set(x, y, z);
      obj.rotation.y = i * 2.4;
      obj.updateMatrix();
      mesh.setMatrixAt(i, obj.matrix);
      mesh.setColorAt(i, new T.Color(c));
    });
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    world.add(mesh);
  }
  const trunks = [],
    leaves = [],
    markers = [],
    reflectors = [];
  for (let d = 0; d < route.length * 5; d += 5) {
    const side = forward(d).cross(up).normalize();
    for (const s of [-1, 1]) {
      const seed = d + s,
        p = at(d);
      if (d % 35 === 0) {
        const post = p.clone().addScaledVector(side, s * 3.14);
        markers.push([
          post.clone().add(V(0, 0.39, 0)),
          0.11,
          1,
          0.11,
          0xeee9da,
        ]);
        reflectors.push([post.add(V(0, 0.73, 0)), 0.12, 0.18, 0.12, 0x1e2926]);
      }
      if (rand(seed) > (p.y > 1200 ? 0.16 : 0.67)) continue;
      const root = p.addScaledVector(side, s * (5 + rand(seed + 2) * 2));
      root.y -= 1.4;
      if (route.some((q) => q.distanceToSquared(root) < 18)) continue;
      const size = p.y > 1200 ? 1 : 3 + rand(seed + 5) * 6;
      trunks.push([
        root.clone().add(V(0, size * 0.35, 0)),
        0.19,
        size * 0.8,
        0.19,
        0x49392b,
      ]);
      for (let i = 0; i < 6; i++) {
        const r = size * (0.52 + rand(seed + i) * 0.26);
        leaves.push([
          root
            .clone()
            .add(
              V(
                Math.cos(i * 4) * size * 0.19,
                size * (0.74 + 0.28 * rand(seed + i)),
                Math.sin(i * 4) * size * 0.19,
              ),
            ),
          r,
          r * 1.25,
          r,
          [0x739350, 0xa2b961, 0xb9c568, 0x719444][
            Math.floor(rand(seed + i) * 4)
          ],
        ]);
      }
    }
  }
  batch(new T.CylinderGeometry(0.6, 1, 1, 7), trunks);
  batch(new T.PlaneGeometry(), leaves, {
    map: canopy(),
    alphaTest: 0.42,
    side: T.DoubleSide,
  });
  batch(new T.BoxGeometry(), markers);
  batch(new T.BoxGeometry(), reflectors);
  return { at, forward };
}
export async function scene(host, points, video) {
  const renderer = new T.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(1.5, devicePixelRatio));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFSoftShadowMap;
  host.append(renderer.domElement);
  const world = new T.Scene(),
    camera = new T.PerspectiveCamera(47, 1, 0.05, 4800),
    group = new T.Group();
  const sun = new T.DirectionalLight(0xffedcd, 2.25);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.normalBias = 0.018;
  Object.assign(sun.shadow.camera, {
    left: -12,
    right: 12,
    top: 12,
    bottom: -12,
    near: 0.1,
    far: 90,
  });
  sun.shadow.camera.updateProjectionMatrix();
  world.add(
    group,
    sun,
    sun.target,
    new T.HemisphereLight(0xdceaff, 0xbab39a, 1.58),
  );
  const animate = rider(group);
  const route = video ? null : await landscape(world, points);
  if (video) {
    const plane = new T.Mesh(
      new T.PlaneGeometry(16, 16),
      new T.ShadowMaterial({ opacity: 0.34 }),
    );
    plane.rotation.x = -Math.PI / 2;
    plane.receiveShadow = true;
    world.add(plane);
  }
  let width, height;
  return (m, phase, { center = 0.5, heading = 0 } = {}) => {
    if (width !== host.clientWidth || height !== host.clientHeight) {
      width = host.clientWidth;
      height = host.clientHeight;
      renderer.setSize(width, height, false);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    }
    const p = route ? route.at(m) : V(),
      dir = route ? route.forward(m) : V(0, 0, -1);
    group.position.copy(p);
    group.rotation.order = "YXZ";
    group.rotation.y = Math.atan2(-dir.x, -dir.z);
    group.rotation.x = Math.asin(dir.y);
    if (video) {
      // Shift the rider and its projected shadow together, pivoting on the rear tyre.
      camera.setViewOffset(
        width,
        height,
        -contactOffset(center, width, height),
        0,
        width,
        height,
      );
      group.rotation.y = -heading;
      group.position.x = 0.5 * Math.sin(heading);
    }
    animate(phase, m);
    sun.target.position.copy(p);
    sun.position.copy(p).add(V(-18, 26, -9));
    camera.position
      .copy(p)
      .addScaledVector(dir, video ? -6.5 : -5.9)
      .addScaledVector(up, video ? 1.55 : 1.88);
    camera.lookAt(
      p
        .clone()
        .addScaledVector(dir, 3)
        .addScaledVector(up, video ? 1.18 : 0.82),
    );
    renderer.render(world, camera);
  };
}
