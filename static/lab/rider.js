import * as T from "./three/three.module.min.js";
const v = (...p) => new T.Vector3(...p),
  up = v(0, 1, 0);
export function rider(parent, alpine = false) {
  const bike = new T.Group();
  parent.add(bike);
  const carbon = 0x17212b,
    skin = 0xc58b66,
    shoe = 0xf0f0df,
    orange = 0xf84c13;
  function shape(group, geometry, color, pos) {
    const o = new T.Mesh(
      geometry,
      new T.MeshStandardMaterial({ color, roughness: 0.65 }),
    );
    o.position.copy(pos);
    o.castShadow = true;
    group.add(o);
    return o;
  }
  function oval(p, x, y, z, c, parent = bike) {
    const o = shape(parent, new T.SphereGeometry(1, 24, 16), c, p);
    o.scale.set(x, y, z);
    return o;
  }
  function bone(a, b, r, c, tip = r) {
    const o = shape(bike, new T.CylinderGeometry(tip, r, 1, 12), c, v());
    function place(start, end) {
      o.position.lerpVectors(start, end, 0.5);
      o.scale.y = start.distanceTo(end);
      o.quaternion.setFromUnitVectors(up, end.clone().sub(start).normalize());
    }
    if (a) place(a, b);
    return place;
  }
  const wheels = [0.5, -0.51].map((z) => {
    const w = new T.Group();
    bike.add(w);
    w.position.set(0, 0.338, z);
    for (const [radius, tube, c] of [
      [0.323, 0.015, carbon],
      [0.3, 0.013, 0x394455],
      [0.317, 0.003, 0xccaa77],
    ]) {
      shape(w, new T.TorusGeometry(radius, tube, 8, 64), c, v()).rotation.y =
        Math.PI / 2;
    }
    for (let i = 0; i < 12; i++)
      shape(
        w,
        new T.CylinderGeometry(0.0018, 0.0018, 0.59, 4),
        0x63717b,
        v(),
      ).rotation.x = (i * Math.PI) / 12;
    return w;
  });
  const hub = v(0, 0.3, 0.06),
    seat = v(0, 0.98, 0.18),
    bar = v(0, 0.93, -0.43);
  for (const [a, b] of [
    [seat, hub],
    [bar, hub],
    [seat, bar],
  ])
    bone(a, b, 0.024, 0x12665c);
  oval(seat, 0.08, 0.028, 0.14, carbon);
  bone(v(-0.21, 0.94, -0.46), v(0.21, 0.94, -0.46), 0.018, carbon);
  for (const y of [0.27, 0.39])
    bone(v(0.056, y, 0.05), v(0.056, 0.34, 0.5), 0.004, carbon);
  shape(
    bike,
    new T.TorusGeometry(0.098, 0.009, 8, 32),
    carbon,
    v(0.05, 0.3, 0.06),
  ).rotation.y = Math.PI / 2;
  oval(v(0, 1.05, 0.14), 0.176, 0.126, 0.152, carbon);
  // Cross sections follow the spine from waistband to shoulders.
  const jersey = shape(
    bike,
    new T.LatheGeometry(
      [
        [0, -0.31],
        [0.155, -0.29],
        [0.16, -0.18],
        [0.145, -0.1],
        [0.18, 0.08],
        [0.215, 0.17],
        [0.196, 0.22],
        [0.08, 0.27],
        [0, 0.27],
      ].map(([x, y]) => new T.Vector2(x, y)),
      32,
    ),
    orange,
    v(0, 1.29, -0.06),
  );
  jersey.scale.z = 0.72;
  jersey.rotation.x = -0.83;
  for (const y of [-0.2, 0.12]) {
    const stripe = shape(
      jersey,
      new T.CylinderGeometry(
        y < 0 ? 0.165 : 0.21,
        y < 0 ? 0.166 : 0.2,
        0.027,
        32,
        1,
        true,
      ),
      y < 0 ? carbon : shoe,
      v(0, y, 0),
    );
    stripe.material.side = T.DoubleSide;
  }
  if (alpine) {
    // Curved number panel stitched to the back of the jersey.
    const cloth = document.createElement("canvas");
    cloth.width = 256;
    cloth.height = 160;
    const ctx = cloth.getContext("2d");
    ctx.fillStyle = "#f8f6df";
    ctx.fillRect(0, 0, 256, 160);
    ctx.fillStyle = "#133a39";
    ctx.fillRect(0, 0, 256, 44);
    ctx.textAlign = "center";
    ctx.fillStyle = "white";
    ctx.font = "bold 32px system-ui";
    ctx.fillText("CLIMBER", 128, 34);
    ctx.fillStyle = "#17212b";
    ctx.font = "900 112px system-ui";
    ctx.fillText("21", 128, 143);
    const patch = shape(
      jersey,
      new T.CylinderGeometry(0.18, 0.16, 0.172, 24, 1, true, -0.78, 1.56),
      0xffffff,
      v(0, -0.013, 0.01),
    );
    patch.material.map = new T.CanvasTexture(cloth);
    patch.material.map.colorSpace = T.SRGBColorSpace;
  }
  const neck = bone(null, null, 0.077, skin);
  const head = new T.Group();
  bike.add(head);
  oval(v(), 0.098, 0.124, 0.116, skin, head);
  oval(v(0, 0.06, 0.01), 0.123, 0.086, 0.164, carbon, head);
  for (let i = -2; i <= 2; i++)
    oval(
      v(i * 0.043, 0.096 - i * i * 0.009, 0.01),
      0.019,
      0.067,
      0.166 - i * i * 0.01,
      shoe,
      head,
    ).rotation.x = 0.12;
  const legs = [-1, 1].map((s) => {
    const axle = v(s * 0.055, 0.338, 0.5),
      hand = v(0.21 * s, 0.95, -0.49);
    bone(axle, hub, 0.012, carbon);
    bone(axle, seat, 0.011, carbon);
    bone(v(s * 0.036, 0.338, -0.51), bar, 0.017, carbon);
    bone(hand, v(0.21 * s, 0.82, -0.44), 0.022, carbon);
    const upperArm = bone(null, null, 0.072, orange, 0.047);
    const elbow = oval(v(), 0.05, 0.052, 0.05, skin);
    const forearm = bone(null, null, 0.047, skin, 0.03);
    oval(hand, 0.04, 0.05, 0.065, carbon);
    const hip = v(s * 0.098, 1.04, 0.135),
      thigh = bone(null, null, 0.091, carbon, 0.062),
      kneeCap = oval(v(), 0.061, 0.071, 0.06, skin),
      shin = bone(null, null, 0.051, skin, 0.03),
      sock = bone(null, null, 0.039, shoe, 0.033),
      foot = oval(v(), 0.05, 0.043, 0.125, shoe),
      crank = bone(null, null, 0.016, carbon);
    return (a) => {
      // Bend the elbow back and slightly out, with both hands on the hoods.
      const shoulder = v(s * 0.165, 0.18, 0)
        .applyQuaternion(jersey.quaternion).add(jersey.position);
      const reach = hand.clone().sub(shoulder);
      const bend = v(s * 0.32, 0, 1).projectOnPlane(reach).normalize();
      elbow.position.lerpVectors(shoulder, hand, 0.5).addScaledVector(
        bend, Math.sqrt(Math.max(0, 0.325 ** 2 - reach.lengthSq() / 4)),
      );
      upperArm(shoulder, elbow.position);
      forearm(elbow.position, hand);
      const ankle = v(
        s * 0.104,
        0.407 + s * 0.17 * Math.cos(a),
        0.06 - s * 0.17 * Math.sin(a),
      );
      const d = ankle.clone().sub(hip);
      const knee = hip
        .clone()
        .lerp(ankle, 0.5)
        .addScaledVector(
          v(0, -d.z, d.y).normalize(),
          Math.sqrt(Math.max(0, 0.425 ** 2 - d.lengthSq() / 4)),
        );
      thigh(hip, knee);
      kneeCap.position.copy(knee);
      shin(knee, ankle);
      sock(knee.clone().lerp(ankle, 0.61), ankle);
      foot.position.copy(ankle).add(v(0, -0.042, -0.026));
      crank(v(s * 0.07, 0.3, 0.06), ankle.clone().add(v(0, -0.1, 0)));
    };
  });
  return (phase, m, slope = 0) => {
    const effort = alpine ? Math.min(1, Math.max(0, slope) * 6) : 0;
    bike.rotation.z = (0.006 + effort * 0.018) * Math.sin(phase);
    const tuck = T.MathUtils.smoothstep(-slope, 0, 0.075);
    const lift = T.MathUtils.smoothstep(slope, 0, 0.16);
    // Rotate around the hips and keep the gaze ahead even in a low tuck.
    jersey.rotation.x = -0.83 - 0.41 * tuck + 0.16 * lift;
    jersey.rotation.z = -0.026 * effort * Math.sin(phase);
    jersey.position.set(0, 0.3, 0).applyQuaternion(jersey.quaternion)
      .add(v(0, 1.085 + effort * 0.008 * Math.cos(2 * phase), 0.16));
    const collar = v(0, 0.23, 0).applyQuaternion(jersey.quaternion).add(jersey.position);
    head.position.copy(collar).add(v(0, 0.12 - 0.04 * tuck, -0.105));
    head.rotation.x = -0.12 * tuck;
    neck(collar, head.position);
    legs.forEach((move) => move(phase));
    wheels.forEach((w) => (w.rotation.x = -m / 0.338));
  };
}
