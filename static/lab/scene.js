import * as T from "./three/three.module.min.js";
const V = (...a) => new T.Vector3(...a),
  up = V(0, 1, 0);
const materials = new Map();
function mesh(parent, geo, color, pos) {
  if (!materials.has(color))
    materials.set(
      color,
      new T.MeshStandardMaterial({
        color,
        flatShading: true,
        side: T.DoubleSide,
      }),
    );
  const obj = new T.Mesh(geo, materials.get(color));
  obj.position.copy(pos);
  parent.add(obj);
  return obj;
}
function oval(parent, pos, color, x, y, z) {
  const obj = mesh(parent, new T.SphereGeometry(1, 14, 10), color, pos);
  obj.scale.set(x, y, z);
  return obj;
}
function rod(parent, a, b, color, r = 0.025) {
  const obj = mesh(parent, new T.CylinderGeometry(r, r, 1, 9), color, V());
  return (from = a, to = b) => {
    obj.position.lerpVectors(from, to, 0.5);
    obj.scale.y = from.distanceTo(to);
    obj.quaternion.setFromUnitVectors(up, to.clone().sub(from).normalize());
  };
}
function cyclist(group) {
  const dark = 0x172437,
    shirt = 0xff5523,
    skin = 0xc48258,
    white = 0xfff9df;
  const link = (a, b, c, r) => rod(group, a, b, c, r)();
  const rear = V(0, 0.35, 0.5),
    front = V(0, 0.35, -0.53),
    hub = V(0, 0.31, 0.05),
    seat = V(0, 0.96, 0.19),
    bar = V(0, 0.95, -0.44);
  for (const pos of [rear, front]) {
    mesh(
      group,
      new T.TorusGeometry(0.325, 0.028, 8, 48),
      dark,
      pos,
    ).rotation.y = Math.PI / 2;
    for (let j = 0; j < 8; j++) {
      let angle = (j * Math.PI) / 8,
        offset = V(0, 0.32 * Math.cos(angle), 0.32 * Math.sin(angle));
      link(pos.clone().add(offset), pos.clone().sub(offset), 0x80939a, 0.004);
    }
  }
  for (const [a, b] of [
    [rear, seat],
    [rear, hub],
    [hub, seat],
    [seat, bar],
    [hub, bar],
    [bar, front],
  ])
    link(a, b, 0x33caba);
  link(V(-0.25, 0.95, -0.44), V(0.25, 0.95, -0.44), dark);
  oval(group, V(0, 1.04, 0.15), dark, 0.182, 0.145, 0.17);
  oval(group, V(0, 1.28, -0.04), shirt, 0.223, 0.37, 0.15).rotation.x = -0.76;
  oval(group, V(0, 1.55, -0.33), skin, 0.117, 0.15, 0.13);
  oval(group, V(0, 1.65, -0.32), white, 0.147, 0.105, 0.19);
  for (const x of [-0.06, 0.06])
    oval(group, V(x, 1.69, -0.21), dark, 0.018, 0.039, 0.06);
  const legs = [-1, 1].map((s) => {
    const elbow = V(0.269 * s, 1.16, -0.25);
    link(V(0.165 * s, 1.42, -0.19), elbow, shirt, 0.072);
    link(elbow, V(0.22 * s, 0.95, -0.44), skin, 0.047);
    const hip = V(0.108 * s, 1.03, 0.15);
    const thigh = rod(group, null, null, dark, 0.084),
      calf = rod(group, null, null, skin, 0.054);
    const shoe = oval(group, V(), white, 0.06, 0.052, 0.13);
    return (phase) => {
      const ankle = V(
        0.108 * s,
        0.405 + s * 0.168 * Math.cos(phase),
        0.05 - s * 0.168 * Math.sin(phase),
      );
      const delta = ankle.clone().sub(hip);
      const knee = hip
        .clone()
        .lerp(ankle, 0.5)
        .addScaledVector(
          V(0, -delta.z, delta.y).normalize(),
          Math.sqrt(Math.max(0, 0.43 ** 2 - delta.lengthSq() / 4)),
        );
      thigh(hip, knee);
      calf(knee, ankle);
      shoe.position.copy(ankle);
      shoe.position.y -= 0.036;
    };
  });
  oval(group, V(0, 0.01, 0), 0x363f40, 0.24, 0.009, 0.9);
  return (phase) => legs.forEach((move) => move(phase));
}
export function scene(host, points) {
  const renderer = new T.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(1.6, devicePixelRatio));
  host.append(renderer.domElement);
  const world = new T.Scene(),
    camera = new T.PerspectiveCamera(54, 1, 0.05, 1100);
  world.fog = new T.FogExp2(0xd3e7df, 0.008);
  world.add(new T.HemisphereLight(0xfffafa, 0x92ad95, 1.85));
  const sun = new T.DirectionalLight(0xffecd0, 2.1);
  sun.position.set(45, 65, 20);
  world.add(sun);
  const path = points.map(([x, y, h]) =>
    V((x - points[0][0]) * 81200, h, -(y - points[0][1]) * 111100),
  );
  const end = (path.length - 1) * 5;
  function at(m) {
    const i = Math.max(0, Math.min(path.length - 2, Math.floor(m / 5)));
    return path[i].clone().lerp(path[i + 1], m / 5 - i);
  }
  const direction = (m) =>
    at(m + 4)
      .sub(at(m - 4))
      .normalize();
  const rider = new T.Group();
  world.add(rider);
  const pedal = cyclist(rider);
  const mountains = new T.Group();
  world.add(mountains);
  for (let i = 0; i < 34; i++) {
    const angle = (i * 2 * Math.PI) / 34;
    mesh(
      mountains,
      new T.ConeGeometry(110, 125 + 53 * Math.sin(i * 31), 7),
      i % 2 ? 0x336565 : 0x507769,
      V(185 * Math.sin(angle), -35, 185 * Math.cos(angle)),
    );
  }
  // A moving corridor follows the OSM route. Share geometry across frames.
  const strips = [
    [-90, -3.3, 0x79a64e],
    [-3.3, 3.3, 0x525d61],
    [3.3, 90, 0x80a956],
    [-3.1, -3, 0xfff2ca],
    [3, 3.1, 0xfff2ca],
  ];
  const roads = strips.map(([left, right, color], k) => {
    const geo = new T.BufferGeometry(),
      pos = new T.BufferAttribute(new Float32Array(81 * 6), 3);
    geo.setAttribute("position", pos);
    const faces = [];
    for (let j = 0; j < 160; j += 2)
      faces.push(j, j + 1, j + 2, j + 1, j + 3, j + 2);
    geo.setIndex(faces);
    const road = mesh(world, geo, color, V(0, k > 2 ? 0.015 : 0, 0));
    road.frustumCulled = false;
    return { geo, pos, left, right };
  });
  const trees = Array.from({ length: 64 }, (_, i) => {
    const tree = new T.Group();
    world.add(tree);
    mesh(tree, new T.CylinderGeometry(0.13, 0.21, 2, 6), 0x694831, V(0, 1, 0));
    for (let j = 0; j < 3; j++)
      mesh(
        tree,
        new T.ConeGeometry(1.55 - j * 0.27, 3, 7),
        [0x175349, 0x216653, 0x398260][j],
        V(0, 2.8 + j, 0),
      );
    return tree;
  });
  let previous;
  function landscape(base) {
    if (previous === base) return;
    previous = base;
    for (let j = 0; j <= 80; j++) {
      const d = base - 20 + j * 2,
        center = at(d),
        right = direction(d).cross(up).normalize();
      for (const { pos, left, right: r } of roads) {
        for (const [side, v] of [left, r].entries()) {
          const p = center.clone().addScaledVector(right, v);
          pos.setXYZ(j * 2 + side, p.x, p.y - (Math.abs(v) > 4 ? 9 : 0), p.z);
        }
      }
    }
    for (const { geo, pos } of roads) {
      pos.needsUpdate = true;
      geo.computeVertexNormals();
    }
    trees.forEach((tree, i) => {
      const d = base - 20 + Math.floor(i / 2) * 5,
        s = i % 2 ? 1 : -1;
      tree.position
        .copy(at(d))
        .addScaledVector(
          direction(d).cross(up).normalize(),
          s * (8 + 3 * Math.sin(d * 1.3 + s)),
        );
      tree.position.y -= 0.9;
      tree.scale.setScalar(1.2 + 0.63 * Math.cos(d * 7 + s));
    });
  }
  return (m, phase) => {
    const w = host.clientWidth,
      h = host.clientHeight;
    if (
      camera.aspect !== w / h ||
      renderer.domElement.clientWidth !== w ||
      previous === undefined
    ) {
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    }
    landscape(Math.floor(m / 10) * 10);
    const p = at(m),
      dir = direction(m);
    rider.position.copy(p);
    rider.quaternion.setFromUnitVectors(
      V(0, 0, -1),
      V(dir.x, 0, dir.z).normalize(),
    );
    rider.rotateX(Math.asin(dir.y));
    pedal(phase);
    mountains.position.copy(p);
    camera.position
      .copy(p)
      .addScaledVector(dir, -5.3)
      .addScaledVector(up, 2.16);
    camera.lookAt(p.clone().addScaledVector(dir, 3).addScaledVector(up, 0.65));
    renderer.render(world, camera);
  };
}
