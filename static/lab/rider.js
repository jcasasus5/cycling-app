// Cyclists: one skinned mesh for body and bicycle, shared by every rider of the climb.
import * as T from "./three/three.module.min.js";
import { RIDER_SHADE } from "./engine/light.js";

const CLOTH = 1, SKIN = 2, GLOSS = 3, METAL = 4, RUBBER = 6, BODY = 7;
// STEER carries everything that turns with the handlebar. The bones of cyclist.bin follow.
const BIKE = 0, STEER = 1, FRONT = 2, REAR = 3, CRANK = 4, FIRST = 5;
const [PELVIS, WAIST, CHEST, NECK, HEAD] = [5, 6, 7, 8, 9];
const CLAVICLE = [10, 11], UPPER = [12, 13], FORE = [14, 15], HAND = [16, 17], THIGH = [18, 19], SHIN = [20, 21], FOOT = [22, 23];
const BONES = 24;
const RADIUS = 0.338, WHEELS = [-0.51, 0.5], BB = [0, 0.285, 0.06], SEAT = [0, 0.985, 0.17], BAR = [0, 0.955, -0.45];
const HINGE = [[0, 0.9, -0.39], [0, 0.71, -0.445]]; // Steering axis.
const V = (...p) => new T.Vector3(...p);
const { clamp, lerp, smoothstep } = T.MathUtils;

const DYES = ["jersey", "fade", "accent", "shorts", "skin", "sock", "shoe", "helmet", "frame", "bottle", "glove", "hair",
  "black", "tyre", "carbon", "steel", "dark", "lamp"];
const KIT = {
  jersey: 0xe2491b, fade: 0xb52c12, accent: 0xf5f1e4, shorts: 0x15191f, skin: 0xb8856a, sock: 0xf2f0e8, shoe: 0xf0efe9,
  helmet: 0xf2f0ea, frame: 0x0f5a50, bottle: 0xe9ecec, glove: 0x191c21, hair: 0x2b1c13,
  black: 0x15181c, tyre: 0x1c1c1d, carbon: 0x131518, steel: 0x9aa0a4, dark: 0x4d5154, lamp: 0xff2a1a, number: 21,
};
const SKINS = [0xb8856a, 0xc99672, 0x8a5a3c, 0xd2a482, 0xa87150], HAIRS = [0x2b1c13, 0x14100e, 0x5a3c22, 0x7a5a34, 0x1d1714];

// Gathers every part in the stored position of its bone.
function assemble(body) {
  const position = [...body.position], normal = [...body.normal], limb = [...body.limb], rest = [], part = [], joints = [], shares = [...body.shares];
  const index = [...body.index];
  for (let i = 0; i < body.n; i++) {
    rest.push(body.rest[3 * i], body.rest[3 * i + 1], body.rest[3 * i + 2], body.shade[i]);
    part.push(0, BODY, 0, 0);
  }
  for (const j of body.joints) joints.push(j + FIRST);
  const add = (geometry, dye, kind, bone, { matrix, blend } = {}) => {
    if (matrix) geometry.applyMatrix4(matrix);
    const local = geometry.attributes.position.array.slice();
    if (bone >= FIRST) geometry.applyMatrix4(body.frames[bone - FIRST]);
    const p = geometry.attributes.position, n = geometry.attributes.normal, first = position.length / 3;
    for (let i = 0; i < p.count; i++) {
      position.push(p.getX(i), p.getY(i), p.getZ(i));
      normal.push(n.getX(i), n.getY(i), n.getZ(i));
      rest.push(local[3 * i], local[3 * i + 1], local[3 * i + 2], 1);
      const [other, amount] = blend ? blend(i, local[3 * i], local[3 * i + 1], local[3 * i + 2]) : [dye, 0];
      part.push(DYES.indexOf(dye), kind, DYES.indexOf(other), amount);
      joints.push(bone, 0, 0, 0);
      shares.push(1, 0, 0, 0);
      limb.push(0, 0);
    }
    const g = geometry.index;
    for (let i = 0; i < (g ? g.count : p.count); i++) index.push(first + (g ? g.getX(i) : i));
    geometry.dispose();
  };
  // Closed skin through elliptical rings: [y, half width, half depth, z, x].
  const loft = (rings, sides = 20, power = 2) => {
    const pos = [], tri = [], n = rings.length;
    const row = (y, w, d, z, x) => {
      for (let i = 0; i <= sides; i++) {
        const a = (i / sides) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a), e = 2 / power;
        pos.push(x + w * Math.sign(c) * Math.abs(c) ** e, y, z + d * Math.sign(s) * Math.abs(s) ** e);
      }
    };
    // Smooth the profile between the given rings.
    const at = (i, k) => (rings[clamp(i, 0, n - 1)][k] ?? 0);
    const fine = [];
    for (let i = 0; i < n - 1; i++)
      for (const t of [0, 0.34, 0.68])
        fine.push([0, 1, 2, 3, 4].map((k) => {
          const [p, q, r, s] = [at(i - 1, k), at(i, k), at(i + 1, k), at(i + 2, k)];
          return k ? q + 0.5 * t * (r - p + t * (2 * p - 5 * q + 4 * r - s + t * (3 * (q - r) + s - p))) : lerp(q, r, t);
        }));
    fine.push([0, 1, 2, 3, 4].map((k) => at(n - 1, k)));
    fine.forEach((r) => row(r[0], Math.max(0.001, r[1]), Math.max(0.001, r[2]), r[3], r[4]));
    const up = fine[fine.length - 1][0] > fine[0][0];
    for (let j = 1; j < fine.length; j++)
      for (let i = 1; i <= sides; i++) {
        const c = j * (sides + 1) + i, a = c - sides - 2;
        if (up) tri.push(a, c, a + 1, a, c - 1, c);
        else tri.push(a, a + 1, c, a, c, c - 1);
      }
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
    g.setIndex(tri);
    g.computeVertexNormals();
    // Close the seam between the first and last side.
    const m = g.attributes.normal;
    for (let j = 0; j < fine.length; j++) {
      const a = j * (sides + 1), b = a + sides, s = V(m.getX(a) + m.getX(b), m.getY(a) + m.getY(b), m.getZ(a) + m.getZ(b)).normalize();
      m.setXYZ(a, ...s);
      m.setXYZ(b, ...s);
    }
    return g;
  };
  const at = (x, y, z) => new T.Matrix4().makeTranslation(x, y, z);
  const ball = (c, r, dye, kind, bone) => add(new T.SphereGeometry(1, 20, 14), dye, kind, bone,
    { matrix: at(...c).scale(V(...[].concat(r, r, r).slice(0, 3))) });
  const tube = (points, r, dye, kind, bone, sides = 10, parts = points.length * 6) =>
    add(new T.TubeGeometry(points.length > 2 ? new T.CatmullRomCurve3(points.map((p) => V(...p))) : new T.LineCurve3(...points.map((p) => V(...p))), points.length > 2 ? parts : 1, r, sides), dye, kind, bone);
  // Tapered straight tube.
  const rod = (a, b, r0, r1, dye, kind, bone, sides = 16) => {
    const from = V(...a), to = V(...b), d = to.clone().sub(from);
    add(new T.CylinderGeometry(r1, r0, d.length(), sides, 1), dye, kind, bone, {
      matrix: new T.Matrix4().compose(from.add(to).multiplyScalar(0.5), new T.Quaternion().setFromUnitVectors(V(0, 1, 0), d.normalize()), V(1, 1, 1)),
    });
  };
  const mid = (a, b, t) => a.map((x, i) => lerp(x, b[i], t));
  // A profile [radius, x] turned around the axle.
  const lathe = (profile, dye, kind, bone, parts = 72) =>
    add(new T.LatheGeometry(profile.map((p) => new T.Vector2(...p)), parts), dye, kind, bone, { matrix: new T.Matrix4().makeRotationZ(-Math.PI / 2) });
  const ring = (r, wide = 0.0145, n = 14) => Array.from({ length: n + 1 }, (_, i) => {
    const a = (i / n) * Math.PI * 2;
    return [r + wide * Math.cos(a), wide * Math.sin(a)];
  });

  // Wheels turn around their own origin.
  for (const b of [FRONT, REAR]) {
    lathe(ring(RADIUS - 0.0145), "tyre", RUBBER, b);
    // Deep carbon rims.
    lathe([[0.312, -0.0125], [0.3, -0.0135], [0.285, -0.0125], [0.27, -0.0085], [0.264, 0], [0.27, 0.0085], [0.285, 0.0125], [0.3, 0.0135], [0.312, 0.0125]], "carbon", GLOSS, b);
    for (let i = 0; i < 20; i++) {
      const a = (i / 20) * Math.PI * 2, t = a + (i % 2 ? 0.5 : -0.5), x = i % 4 < 2 ? 0.028 : -0.028;
      rod([x, 0.02 * Math.cos(t), 0.02 * Math.sin(t)], [0, 0.268 * Math.cos(a), 0.268 * Math.sin(a)], 0.0011, 0.0011, "dark", METAL, b, 4);
    }
    lathe([[0.001, -0.047], [0.011, -0.047], [0.012, -0.034], [0.021, -0.03], [0.021, -0.025], [0.013, -0.02], [0.013, 0.02], [0.021, 0.025], [0.021, 0.03], [0.012, 0.034], [0.011, 0.047], [0.001, 0.047]], "black", GLOSS, b, 24);
    // Brake discs, valve.
    for (const side of [-1, 1]) add(new T.RingGeometry(0.054, 0.074, 40), "steel", METAL, b, { matrix: at(-0.0418 + side * 0.0006, 0, 0).multiply(new T.Matrix4().makeRotationY((side * Math.PI) / 2)) });
    for (let i = 0; i < 5; i++) rod([-0.042, 0.014 * Math.cos(i * 1.257), 0.014 * Math.sin(i * 1.257)], [-0.042, 0.056 * Math.cos(i * 1.257 + 0.5), 0.056 * Math.sin(i * 1.257 + 0.5)], 0.0025, 0.0025, "black", METAL, b, 5);
    rod([0, 0.225, 0.012], [0, 0.268, 0.013], 0.0022, 0.003, "black", METAL, b, 6);
  }
  for (let i = 0; i < 9; i++) lathe([[0.012, 0.018 + i * 0.0032], [0.054 - i * 0.0041, 0.018 + i * 0.0032], [0.054 - i * 0.0041, 0.0196 + i * 0.0032], [0.012, 0.0196 + i * 0.0032]], "steel", METAL, REAR, 28);

  // Frame: head tube at the front, the saddle over the rear wheel.
  const crown = HINGE[1], joint = [0, 0.8, 0.165], down = [[0, 0.735, -0.43], [0, 0.31, 0.05]];
  rod(HINGE[0], crown, 0.022, 0.027, "frame", GLOSS, BIKE);
  rod(...down, 0.029, 0.034, "frame", GLOSS, BIKE);
  rod(mid(...down, 0.3), mid(...down, 0.62), 0.0312, 0.0329, "accent", GLOSS, BIKE);
  rod(mid(...down, 0.335), mid(...down, 0.585), 0.0317, 0.0331, "frame", GLOSS, BIKE);
  rod([0, 0.845, -0.4], joint, 0.022, 0.018, "frame", GLOSS, BIKE);
  rod(BB, joint, 0.025, 0.018, "frame", GLOSS, BIKE);
  rod([0, 0.785, 0.162], [0, 0.812, 0.1675], 0.0215, 0.0215, "black", GLOSS, BIKE);
  rod(joint, [0, 0.965, 0.195], 0.0135, 0.0135, "carbon", GLOSS, BIKE);
  rod([-0.045, ...BB.slice(1)], [0.045, ...BB.slice(1)], 0.028, 0.028, "black", GLOSS, BIKE);
  for (const s of [-1, 1]) {
    tube([[s * 0.022, 0.3, 0.09], [s * 0.05, 0.31, 0.24], [s * 0.066, RADIUS, 0.5]], 0.0125, "frame", GLOSS, BIKE);
    tube([[s * 0.014, 0.74, 0.17], [s * 0.05, 0.6, 0.29], [s * 0.066, RADIUS + 0.012, 0.495]], 0.0085, "frame", GLOSS, BIKE);
    rod([s * 0.05, RADIUS, 0.5], [s * 0.074, RADIUS, 0.5], 0.014, 0.012, "black", GLOSS, BIKE, 12);
    // Fork, and drop bars with taped tops, hoods and levers.
    tube([[s * 0.02, 0.715, -0.445], [s * 0.052, 0.62, -0.462], [s * 0.058, RADIUS, -0.51]], 0.0145, "frame", GLOSS, STEER);
    rod([s * 0.046, RADIUS, -0.51], [s * 0.066, RADIUS, -0.51], 0.013, 0.012, "black", GLOSS, STEER, 12);
    tube([[s * 0.0, ...BAR.slice(1)], [s * 0.05, 0.956, -0.452], [s * 0.1, 0.957, -0.455]], 0.0135, "carbon", GLOSS, STEER, 12);
    tube([[s * 0.07, 0.957, -0.454], [s * 0.12, 0.957, -0.456], [s * 0.185, 0.957, -0.464], [s * 0.203, 0.958, -0.5], [s * 0.206, 0.945, -0.55], [s * 0.21, 0.89, -0.565], [s * 0.214, 0.835, -0.53], [s * 0.218, 0.825, -0.45], [s * 0.219, 0.825, -0.41]], 0.0155, "black", CLOTH, STEER, 12, 60);
    tube([[s * 0.205, 0.955, -0.515], [s * 0.204, 0.966, -0.56], [s * 0.201, 0.985, -0.592], [s * 0.2, 1.012, -0.607]], 0.0195, "black", RUBBER, STEER, 14);
    ball([s * 0.2, 1.016, -0.608], [0.0175, 0.017, 0.0165], "black", RUBBER, STEER);
    tube([[s * 0.205, 0.962, -0.6], [s * 0.211, 0.91, -0.627], [s * 0.215, 0.85, -0.605]], 0.0065, "dark", METAL, STEER, 8);
    // Rails of the saddle.
    tube([[s * 0.02, 0.978, 0.08], [s * 0.022, 0.962, 0.13], [s * 0.022, 0.962, 0.22], [s * 0.034, 0.982, 0.27]], 0.0035, "steel", METAL, BIKE, 6);
  }
  rod([0, 0.905, -0.385], BAR, 0.018, 0.02, "black", GLOSS, STEER);
  rod([0, 0.893, -0.392], [0, 0.918, -0.3845], 0.0225, 0.0215, "black", GLOSS, STEER);
  add(new T.BoxGeometry(0.052, 0.014, 0.084), "black", GLOSS, STEER, { matrix: at(0, 0.985, -0.52).multiply(new T.Matrix4().makeRotationX(0.12)) });
  add(new T.PlaneGeometry(0.042, 0.066), "steel", GLOSS, STEER, { matrix: at(0, 0.9925, -0.52).multiply(new T.Matrix4().makeRotationX(0.12 - Math.PI / 2)) });
  // Hydraulic hoses and brake calipers.
  tube([[0.05, 0.94, -0.46], [0.045, 0.87, -0.53], [0.02, 0.8, -0.5], [0.012, 0.74, -0.462]], 0.0026, "black", RUBBER, STEER, 6);
  tube([[-0.05, 0.94, -0.46], [-0.045, 0.86, -0.525], [-0.018, 0.79, -0.485], [-0.014, 0.735, -0.45]], 0.0026, "black", RUBBER, STEER, 6);
  add(new T.BoxGeometry(0.02, 0.05, 0.03), "black", METAL, STEER, { matrix: at(-0.05, RADIUS + 0.06, -0.485) });
  add(new T.BoxGeometry(0.02, 0.03, 0.05), "black", METAL, BIKE, { matrix: at(-0.05, RADIUS + 0.012, 0.43) });
  // Bottles in their cages.
  for (const [a, b] of [[[0, 0.44, 0.0], [0, 0.6, -0.17]], [[0.0, 0.42, 0.075], [0.0, 0.6, 0.1]]]) {
    const d = V(...b).sub(V(...a)).normalize(), side = V(0, d.z, -d.y).multiplyScalar(-0.062);
    if (side.y < 0) side.negate();
    const p = V(...a).add(side), q = V(...b).add(side), on = (t) => p.clone().addScaledVector(d, t).toArray();
    rod(on(0), on(0.115), 0.036, 0.036, "bottle", CLOTH, BIKE, 20);
    rod(on(0.115), on(0.135), 0.036, 0.031, "bottle", CLOTH, BIKE, 20);
    rod(on(0.135), on(0.17), 0.034, 0.034, "bottle", CLOTH, BIKE, 20);
    rod(on(0.17), on(0.185), 0.034, 0.026, "black", CLOTH, BIKE, 16);
    rod(on(0.185), on(0.205), 0.012, 0.01, "black", CLOTH, BIKE, 12);
    rod(on(0.03), on(0.045), 0.0385, 0.0385, "carbon", GLOSS, BIKE, 20);
    rod(on(0.09), on(0.098), 0.0385, 0.0385, "carbon", GLOSS, BIKE, 20);
  }
  add(loft([[-0.135, 0.004, 0.008, 0], [-0.12, 0.018, 0.014, 0], [-0.02, 0.026, 0.017, 0], [0.06, 0.055, 0.02, -0.004], [0.115, 0.074, 0.022, -0.009], [0.14, 0.055, 0.014, -0.012], [0.146, 0.004, 0.004, -0.012]]), "black", RUBBER, BIKE,
    { matrix: at(...SEAT).multiply(new T.Matrix4().makeRotationX(Math.PI / 2)) });
  ball([0, 0.875, 0.196], [0.013, 0.024, 0.012], "lamp", GLOSS, BIKE);
  // Drivetrain on the right-hand side.
  tube([[0.046, 0.388, 0.06], [0.036, 0.386, 0.5]], 0.0036, "dark", METAL, BIKE, 5);
  tube([[0.046, 0.186, 0.075], [0.044, 0.2, 0.44], [0.044, 0.235, 0.515], [0.036, 0.292, 0.525]], 0.0036, "dark", METAL, BIKE, 5);
  tube([[0.066, 0.33, 0.512], [0.07, 0.292, 0.535], [0.052, 0.25, 0.525], [0.05, 0.2, 0.47]], 0.009, "black", GLOSS, BIKE, 8);
  for (const p of [[0.044, 0.272, 0.528], [0.044, 0.212, 0.47]]) rod([p[0] - 0.004, p[1], p[2]], [p[0] + 0.004, p[1], p[2]], 0.022, 0.022, "black", GLOSS, BIKE, 16);
  add(new T.BoxGeometry(0.02, 0.05, 0.035), "black", GLOSS, BIKE, { matrix: at(0.036, 0.415, 0.075) });
  for (const [r0, r1, x] of [[0.07, 0.098, 0.05], [0.06, 0.077, 0.042]]) lathe([[r0, x - 0.0015], [r1, x - 0.0015], [r1, x + 0.0015], [r0, x + 0.0015]], "dark", METAL, CRANK, 52);
  for (let i = 0; i < 4; i++) rod([0.053, 0, 0], [0.051, 0.08 * Math.cos(i * 1.571 + 0.8), 0.08 * Math.sin(i * 1.571 + 0.8)], 0.013, 0.008, "black", GLOSS, CRANK, 8);
  // At rest the right-hand pedal is at the bottom.
  for (const s of [-1, 1]) {
    rod([s * 0.06, 0, 0], [s * 0.074, s * -0.17, 0], 0.0155, 0.0115, "carbon", GLOSS, CRANK, 12);
    rod([s * 0.068, s * -0.17, 0], [s * 0.12, s * -0.17, 0], 0.0075, 0.006, "steel", METAL, CRANK, 8);
  }

  for (const k of [0, 1]) {
    const s = k ? 1 : -1;
    // Shoe around the ankle, toes forward (-z), sole at y = -0.075.
    const flat = new T.Matrix4().makeRotationX(Math.PI / 2);
    add(loft([[-0.162, 0.006, 0.006, 0.052], [-0.155, 0.024, 0.014, 0.05], [-0.13, 0.039, 0.022, 0.045], [-0.09, 0.0455, 0.03, 0.038], [-0.03, 0.041, 0.041, 0.027], [0.01, 0.0365, 0.05, 0.016], [0.05, 0.0345, 0.052, 0.014], [0.078, 0.026, 0.044, 0.02], [0.09, 0.004, 0.02, 0.03]], 24, 2.3),
      "shoe", GLOSS, FOOT[k], { matrix: flat });
    // Dial, strap and carbon sole.
    rod([s * 0.024, 0.017, -0.035], [s * 0.031, 0.027, -0.037], 0.011, 0.011, "black", GLOSS, FOOT[k], 14);
    add(loft([[-0.158, 0.012, 0.005, 0], [-0.13, 0.036, 0.0065, 0], [-0.08, 0.043, 0.0065, 0], [-0.01, 0.031, 0.0065, 0], [0.05, 0.032, 0.008, 0], [0.082, 0.02, 0.008, 0]], 18, 3), "carbon", GLOSS, FOOT[k], { matrix: at(0, -0.0745, 0).multiply(flat) });
    add(new T.BoxGeometry(0.066, 0.013, 0.062), "dark", METAL, FOOT[k], { matrix: at(0, -0.091, -0.095) });
  }

  // Wrap-around glasses.
  const lens = new T.SphereGeometry(1, 28, 10, Math.PI * 1.12, Math.PI * 0.76, Math.PI * 0.34, Math.PI * 0.32);
  add(lens, "black", GLOSS, HEAD, { matrix: at(0, 0.056, -0.03).scale(V(0.079, 0.052, 0.094)) });
  for (const s of [-1, 1]) {
    tube([[s * 0.071, 0.066, -0.066], [s * 0.081, 0.066, -0.03], [s * 0.081, 0.06, 0.012]], 0.0032, "black", GLOSS, HEAD, 6);
    // Straps, joined under the ear.
    tube([[s * 0.082, 0.085, -0.055], [s * 0.083, 0.03, -0.018], [s * 0.066, -0.035, -0.03], [0, -0.056, -0.068]], 0.0034, "black", CLOTH, HEAD, 6, 24);
    tube([[s * 0.08, 0.075, 0.05], [s * 0.086, 0.045, 0.016], [s * 0.083, 0.026, -0.016]], 0.0032, "black", CLOTH, HEAD, 6);
  }
  // Helmet with longitudinal vents, lower at the back.
  const shell = new T.SphereGeometry(1, 72, 36, 0, Math.PI * 2, 0, Math.PI * 0.57), q = shell.attributes.position, vents = [];
  for (let i = 0; i < q.count; i++) {
    const x = q.getX(i), y = q.getY(i), z = q.getZ(i);
    const rib = Math.cos(x * 14.4), band = smoothstep(y, 0.16, 0.4) * smoothstep(0.93 - Math.abs(z + 0.02), 0, 0.2);
    const bridge = smoothstep(Math.abs(Math.sin(z * 1.9 + 0.5)), 0.06, 0.2); // Cross ribs.
    const vent = smoothstep(-rib, 0.05, 0.5) * band * bridge;
    vents.push(vent);
    const k = 1 - 0.13 * vent, back = Math.max(0, z);
    q.setXYZ(i, x * (0.093 - 0.008 * back) * k, y * 0.098 * k - 0.018 * back * back + (y < 0.05 ? 0.006 * Math.cos(z * 3) : 0), (z * 0.128 + 0.012 * back) * k);
  }
  shell.computeVertexNormals();
  add(shell, "helmet", GLOSS, HEAD, {
    matrix: at(0, 0.076, -0.004).multiply(new T.Matrix4().makeRotationX(0.07)),
    blend: (i, x, y) => (vents[i] > 0.02 ? ["black", 0.9 * smoothstep(vents[i], 0.3, 0.9)] : ["accent", 1 - smoothstep(y, 0.081, 0.087)]),
  });
  // The dark inner side and the retention dial at the nape.
  const inner = new T.SphereGeometry(1, 36, 12, 0, Math.PI * 2, 0, Math.PI * 0.56);
  add(inner, "black", CLOTH, HEAD, { matrix: at(0, 0.074, -0.003).multiply(new T.Matrix4().makeRotationX(0.07)).scale(V(0.0835, 0.0885, 0.117)) });
  tube([[-0.066, 0.052, 0.066], [0, 0.036, 0.1], [0.066, 0.052, 0.066]], 0.006, "black", CLOTH, HEAD, 8);

  const g = new T.BufferGeometry();
  for (const [name, list, size] of [["position", position, 3], ["normal", normal, 3], ["rest", rest, 4], ["part", part, 4], ["joints", joints, 4], ["shares", shares, 4], ["limb", limb, 2]])
    g.setAttribute(name, name === "joints" ? new T.Uint8BufferAttribute(list, size) : new T.Float32BufferAttribute(list, size));
  g.setIndex(index);
  return g;
}

// Jersey seen from behind on the left half of the picture, from the front on the right.
const ART = { x: 0.4, bottom: 0.15, height: 0.55 };
function outfit(kit) {
  const canvas = document.createElement("canvas"), W = 512, H = 704;
  canvas.width = 2 * W;
  canvas.height = H;
  const ctx = canvas.getContext("2d"), y = (h) => (1 - (h - ART.bottom) / ART.height) * H, w = (m) => (m / ART.x) * W;
  const color = (v) => (typeof v === "number" ? "#" + v.toString(16).padStart(6, "0") : v);
  const fade = ctx.createLinearGradient(0, y(0.52), 0, y(0.17));
  fade.addColorStop(0, color(kit.jersey));
  fade.addColorStop(0.45, color(kit.jersey));
  fade.addColorStop(1, color(kit.fade));
  ctx.fillStyle = fade;
  ctx.fillRect(0, 0, 2 * W, H);
  for (const centre of [W / 2, W * 1.5]) {
    ctx.fillStyle = color(kit.accent);
    ctx.textAlign = "center";
    ctx.font = "800 46px system-ui, sans-serif";
    ctx.fillText(kit.team ?? "CLIMBER", centre, y(centre < W ? 0.488 : 0.5), w(0.2));
  }
  // Zip.
  ctx.fillStyle = "rgba(0,0,0,.45)";
  ctx.fillRect(W * 1.5 - 2, 0, 4, H);
  // Three pockets, darker inside their upper edge.
  const [left, right, top, bottom] = [W / 2 - w(0.105), W / 2 + w(0.105), y(0.3), y(0.2)];
  const depth = ctx.createLinearGradient(0, top, 0, top + 22);
  depth.addColorStop(0, "rgba(0,0,0,.42)");
  depth.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = depth;
  ctx.fillRect(left, top, right - left, 22);
  ctx.strokeStyle = "rgba(0,0,0,.3)";
  ctx.lineWidth = 3;
  ctx.strokeRect(left, top, right - left, bottom - top);
  for (const x of [-0.036, 0.036]) { ctx.beginPath(); ctx.moveTo(W / 2 + w(x), top); ctx.lineTo(W / 2 + w(x), bottom); ctx.stroke(); }
  ctx.fillStyle = "rgba(255,255,255,.55)";
  ctx.fillRect(left + 4, top - 5, right - left - 8, 3);
  if (kit.number !== null) {
    const [a, b, c, d] = [W / 2 - w(0.058), y(0.455), w(0.104), y(0.335) - y(0.455)];
    ctx.fillStyle = "#f7f5ea";
    ctx.fillRect(a, b, c, d);
    ctx.fillStyle = "#15181c";
    ctx.font = "900 108px system-ui, sans-serif";
    ctx.fillText(String(kit.number), W / 2, b + d * 0.76, c * 0.86);
    ctx.fillStyle = "#8d9298";
    for (const [px, py] of [[a + 9, b + 9], [a + c - 9, b + 9], [a + 9, b + d - 9], [a + c - 9, b + d - 9]]) { ctx.beginPath(); ctx.arc(px, py, 4, 0, 7); ctx.fill(); }
  }
  const map = new T.CanvasTexture(canvas);
  map.flipY = false;
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 8;
  return map;
}

const SKINNING = `
attribute vec4 joints, shares;
uniform mat4 bones[${BONES}];
mat4 pose() {
  mat4 m = bones[int(joints.x + .5)] * shares.x;
  if (shares.y > 0.) m += bones[int(joints.y + .5)] * shares.y;
  if (shares.z > 0.) m += bones[int(joints.z + .5)] * shares.z;
  if (shares.w > 0.) m += bones[int(joints.w + .5)] * shares.w;
  return m;
}`;

// Where the hands go: tops, hoods and drops. Wrist, back of the hand, fingers and elbow.
const GRIPS = [
  { wrist: [0.118, 1.003, -0.385], back: [0.18, 1, 0.12], ahead: [-0.12, -0.32, -1], elbow: [0.8, -0.6, 0.35] },
  { wrist: [0.203, 1.022, -0.487], back: [0.75, 0.6, 0], ahead: [-0.03, -0.12, -1], elbow: [0.55, -0.8, 0.3] },
  { wrist: [0.216, 0.888, -0.447], back: [0.9, 0.3, 0.15], ahead: [0, -0.1, -1], elbow: [0.5, -0.7, 0.45] },
];
// Forward bend of pelvis, waist and chest for each grip, and out of the saddle.
const BENDS = [[0.56, 0.2, 0.16], [0.64, 0.23, 0.19], [0.8, 0.29, 0.24]], RISEN = [0.5, 0.13, 0.09];

// The riders of a climb. light: result of lighting(). body: result of loadBody().
export function cyclists(light, body) {
  const geometry = assemble(body);
  const inverse = body.frames.map((m) => m.clone().invert());
  // Position of a bone in the frame of another.
  const link = (from, to) => V().setFromMatrixPosition(inverse[from - FIRST].clone().multiply(body.frames[to - FIRST]));
  const LINK = {
    waist: link(PELVIS, WAIST), chest: link(WAIST, CHEST), neck: link(CHEST, NECK), head: link(NECK, HEAD),
    clavicle: CLAVICLE.map((b) => link(CHEST, b)), shoulder: UPPER.map((b, k) => link(CLAVICLE[k], b)), hip: THIGH.map((b) => link(PELVIS, b)),
  };
  const ARM = [link(UPPER[1], FORE[1]).length(), link(FORE[1], HAND[1]).length()];
  const LEG = [link(THIGH[1], SHIN[1]).length(), link(SHIN[1], FOOT[1]).length()];

  const caster = new T.ShaderMaterial({
    side: T.DoubleSide, uniforms: { bones: { value: [] } },
    vertexShader: SKINNING + `void main() { gl_Position = projectionMatrix * modelViewMatrix * pose() * vec4(position, 1.); }`,
    fragmentShader: "void main() { gl_FragColor = vec4(1.); }",
  });

  // Sky hidden by the bicycle: without it, riders in the shade seem to float.
  const carpet = new T.PlaneGeometry(1.5, 2.5).rotateX(-Math.PI / 2);
  const grounding = {
    vertex: `varying vec2 vAt;
      void main() { vAt = position.xz; vNormal = vec3(0., 1., 0.); place(position + vec3(0., .008, 0.)); }`,
    fragment: `uniform float opacity;
      varying vec2 vAt;
      float touch(float z) { vec2 d = (vAt - vec2(0., z)) / vec2(.035, .13); return exp(-dot(d, d)); }
      void main() {
        vec2 wide = vAt / vec2(.3, .8);
        float under = exp(-pow(vAt.x / .05, 2.)) * (1. - smoothstep(.55, .85, abs(vAt.y)));
        float a = .34 * exp(-dot(wide, wide)) + .16 * under + .5 * (touch(${WHEELS[0]}) + touch(${WHEELS[1]}));
        a *= opacity * (1. - smoothstep(60., 110., length(vRel)));
        if (a < .004) discard;
        gl_FragColor = vec4(0., 0., 0., min(.8, a));
      }`,
    transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
  };

  // parent: group placed on the road, facing -z. kit: colours of DYES, number and team.
  // seed tells the habits of one rider from another's. shadow: "contact" (one rider only) or "crowd".
  function join(parent, { kit = {}, seed = 0, shadow = "contact" } = {}) {
    kit = { ...KIT, skin: SKINS[seed % 5], hair: HAIRS[seed % 5], ...kit };
    if (kit.fade === KIT.fade && kit.jersey !== KIT.jersey) kit.fade = "#" + new T.Color(kit.jersey).multiplyScalar(0.6).getHexString();
    const bones = Array.from({ length: BONES }, () => new T.Matrix4()), pose = { value: bones }, opacity = { value: 1 };
    const art = { value: outfit(kit) }, dye = { value: DYES.map((name) => new T.Vector3(...new T.Color(kit[name]).toArray())) };
    const material = light.material({
      uniforms: { bones: pose, art, dye, ...light.rider.uniforms, opacity },
      vertex: SKINNING + `
        attribute vec4 rest, part;
        attribute vec2 limb;
        uniform vec3 dye[${DYES.length}];
        varying vec4 vTint, vRest;
        varying vec2 vLimb;
        void main() {
          mat4 m = pose();
          vTint = vec4(mix(dye[int(part.x + .5)], dye[int(part.z + .5)], part.w), part.y);
          vRest = rest; vLimb = limb;
          vNormal = mat3(modelMatrix) * mat3(m) * normal;
          place((m * vec4(position, 1.)).xyz);
        }`,
      fragment: RIDER_SHADE + `
        uniform sampler2D art;
        uniform float opacity;
        uniform vec3 dye[${DYES.length}];
        varying vec4 vTint, vRest;
        varying vec2 vLimb;
        float past(float x, float at) { return clamp((x - at) / max(fwidth(x), 1e-4) + .5, 0., 1.); }
        // Clothes painted on the body by the distance along limbs and trunk. Returns how much is skin.
        float dress(inout vec3 c, out float hem) {
          float arm = vLimb.x, leg = vLimb.y, y = vRest.y, z = vRest.z;
          vec2 at = vec2(clamp(vRest.x / ${ART.x.toFixed(2)}, -.5, .5), 1. - (y - ${ART.bottom.toFixed(2)}) / ${ART.height.toFixed(2)});
          float front = past(-z, .04);
          vec3 jersey = textureGrad(art, vec2(mix(.25 + at.x * .5, .75 - at.x * .5, front), at.y), dFdx(at) * .5, dFdy(at) * .5).rgb;
          // Side panels with their piping, from the armpit to the hip.
          float side = abs(z + .04) - mix(.036, .012, smoothstep(.18, .5, y)), trunk = step(.06, abs(vRest.x)) * (1. - past(y, .5));
          jersey = mix(jersey, dye[2], (1. - past(side, .0045)) * trunk);
          jersey = mix(jersey, dye[3], (1. - past(side, 0.)) * trunk);
          jersey = mix(jersey, dye[0], smoothstep(.02, .12, arm));
          jersey = mix(jersey, dye[2], past(arm, .485));
          // Collar, lower at the throat.
          float neck = y - .686 - .35 * (z + .015);
          jersey = mix(jersey, dye[2], past(neck, -.004));
          // The jersey falls over the shorts.
          float waist = y - .19 + .1 * z;
          vec3 shorts = mix(dye[3], dye[2], past(leg, .775));
          c = mix(shorts, jersey, past(waist, 0.));
          float skin = max(past(arm, .53) * (1. - past(arm, 1.98)), past(neck, .021)) ;
          skin = max(skin, past(leg, .805) * (1. - past(leg, 1.6)));
          skin = max(skin, past(arm, 2.62));
          c = mix(c, dye[10], past(arm, 1.98));
          c = mix(c, dye[5], past(leg, 1.6));
          c = mix(c, dye[2] * .25, past(leg, 1.63) * (1. - past(leg, 1.65)));
          vec3 flesh = dye[4];
          float strands = texture2D(noiseMap, vRest.xy * vec2(9., 2.)).r;
          float hair = smoothstep(.0, .012, y - .807 - .5 * max(0., -.03 - z) + (strands - .5) * .02) * smoothstep(-.055, -.04, z) * step(.75, y);
          hair *= 1. - smoothstep(.077, .081, abs(vRest.x));
          c = mix(c, mix(flesh, dye[11] * (.6 + .8 * strands), hair), skin);
          // Shade where the fabric ends.
          hem = 1. - .45 * max(max(exp(-pow((arm - .54) / .012, 2.)), exp(-pow((leg - .812) / .008, 2.))), max(exp(-pow(waist / .005, 2.)), exp(-pow((leg - 1.592) / .008, 2.))));
          return skin * (1. - hair);
        }
        void main() {
          if (opacity < 1. && grain() > opacity) discard;
          vec3 n = normalize(vNormal), v = normalize(vRel), p = worldPoint();
          if (!gl_FrontFacing) n = -n;
          float kind = floor(vTint.a + .5), shut = vRest.w;
          vec3 c = vTint.rgb;
          if (kind == ${BODY}.) {
            float hem, skin = dress(c, hem);
            shut *= hem;
            kind = skin > .5 ? 2. : 1.;
            // The back stretches the jersey. The waist and the armpits gather it.
            if (skin < .5) {
              float loose = .35 + .65 * exp(-pow((vRest.y - .24) / .05, 2.)) + .5 * smoothstep(.0, .1, vLimb.x) * (1. - smoothstep(.3, .5, vLimb.x));
              loose *= 1. - .7 * smoothstep(.19, .17, vRest.y);
              float fold = texture2D(noiseMap, vec2(vRest.x * .8, vRest.y * 3.3 + vRest.z * 1.4)).g - .5;
              float weave = texture2D(noiseMap, vRest.xy * 6. + vRest.z).r - .5;
              n = normalize(n + (vec3(fold * .5, fold, -fold * .7) * .8 + weave * .12) * loose);
            } else {
              float pores = texture2D(noiseMap, vRest.xy * 5. + vRest.zx * 3.).r - .5;
              n = normalize(n + pores * .04);
              c *= 1. + pores * .05;
              // Blood shows in elbows, knees, ears and neck.
              float warm = exp(-pow((vLimb.x - 1.) / .12, 2.)) + exp(-pow((vLimb.y - 1.) / .1, 2.)) + .6 * smoothstep(.07, .085, abs(vRest.x)) * step(.75, vRest.y);
              c *= mix(vec3(1.), vec3(1.08, .88, .84), min(1., warm) * .7);
            }
          } else if (kind == 1.) {
            float fold = texture2D(noiseMap, vRest.xy * 3.1 + vRest.z).g - .5;
            n = normalize(n + vec3(fold, fold * .6, -fold) * .2);
          }
          bool cloth = kind == 1.;
          vec2 l = lightAt(p.xz);
          l.y *= mix(.28, 1., shut);
          float shade = mix(1., castShadow(n, 0.), shadowOn) * riderShade(n) * mix(.7, 1., smoothstep(.05, .5, shut));
          float d = dot(n, sunDir), rim = pow(1. - max(0., dot(n, -v)), 4.);
          vec3 direct = vec3(max(0., d));
          if (kind == 2.) direct = max(vec3(0.), (d + vec3(.32, .16, .1)) / vec3(1.32, 1.16, 1.1));
          else if (cloth) direct = vec3(max(0., (d + .12) / 1.12));
          // Light bounced by the asphalt from below and shade between body and bicycle.
          float low = smoothstep(.0, .9, p.y - cameraPosition.y + 1.7);
          vec3 lit = c * (sunColor * direct * l.x * shade + ambient(n) * l.y * mix(.7, 1.05, low));
          vec3 h = normalize(sunDir - v);
          float nh = max(0., dot(n, h));
          vec3 e = reflect(v, n);
          vec3 around = mix(bounceColor * .5, mix(haze, zenith, clamp(e.y, 0., 1.)) * 1.5, smoothstep(-.15, .2, e.y)) * l.y;
          if (kind == 3.) lit += sunColor * l.x * shade * pow(nh, 90.) * .9 + around * (.05 + .55 * rim);
          else if (kind == 4.) lit = lit * .6 + sunColor * l.x * shade * pow(nh, 40.) * .6 + around * mix(c, vec3(1.), rim) * .55;
          else if (kind == 2.) lit += sunColor * l.x * shade * (pow(nh, 18.) * .07 + pow(nh, 60.) * .1) + around * rim * .22;
          else if (kind == 6.) lit += sunColor * l.x * shade * pow(nh, 16.) * .05 + around * rim * .08;
          else lit += c * around * rim * .6 + sunColor * l.x * shade * pow(nh, 10.) * .012;
          gl_FragColor = finish(lit, 1.);
        }`,
      side: T.DoubleSide,
    });
    const figure = new T.Mesh(geometry, material);
    figure.frustumCulled = false;
    figure.renderOrder = -1;
    figure.name = "rider";
    const ground = new T.Mesh(carpet, light.material({ ...grounding, uniforms: { opacity } }));
    ground.renderOrder = 6;
    ground.name = "grounding";
    parent.add(figure, ground);
    const dark = new T.Mesh(geometry, caster.clone());
    dark.material.uniforms.bones = pose;
    dark.frustumCulled = false;
    dark.matrixAutoUpdate = false;
    (shadow === "contact" ? light.rider : light.crowd).scene.add(dark);

    const X = V(), Y = V(), Z = V(), shift = new T.Matrix4(), spin = new T.Matrix4(), euler = new T.Euler();
    // Frame at a with y away from b and its front (-z) facing ahead.
    function limb(matrix, a, b, ahead) {
      Y.subVectors(a, b).normalize();
      Z.copy(ahead).negate().addScaledVector(Y, Y.dot(ahead)).normalize();
      return matrix.makeBasis(X.crossVectors(Y, Z), Y, Z).setPosition(a);
    }
    // Middle joint of a limb with two segments.
    function hinge(a, b, [l0, l1], bend) {
      const d = b.clone().sub(a), far = d.length(), reach = Math.min(far, l0 + l1 - 0.001);
      if (far > reach) b.copy(a).addScaledVector(d, reach / far);
      d.divideScalar(far);
      const along = (reach * reach + l0 * l0 - l1 * l1) / (2 * reach);
      bend.addScaledVector(d, -bend.dot(d)).normalize();
      return a.clone().addScaledVector(d, along).addScaledVector(bend, Math.sqrt(Math.max(0, l0 * l0 - along * along)));
    }
    // A bone hanging from another, turned around its own joint.
    const hang = (bone, from, offset, x, y, z) => bones[bone].copy(bones[from]).multiply(shift.makeTranslation(...offset))
      .multiply(spin.makeRotationFromEuler(euler.set(x, y, z)));
    const between = (list, key, g) => {
      const i = Math.min(1, Math.floor(g));
      return V(...list[i][key]).lerp(V(...list[i + 1][key]), g - i);
    };
    const axis = V(...HINGE[0]).sub(V(...HINGE[1])).normalize(), pivot = V(...HINGE[1]);

    const now = {}; // Everything that changes slowly.
    let before = null, turned = 0, clock = seed * 37.7, rise = 0;
    const grip = [1, 1];
    // stand: out of the saddle. effort: share of the FTP. bend: sine of the turn every 4 m.
    function animate(phase, m, slope = 0, { dt = 1 / 60, stand = false, effort = 0.7, bend = 0 } = {}) {
      const jump = before === null || Math.abs(m - before) > 30;
      const ease = (key, goal, seconds) => (now[key] = jump || !(key in now) ? goal : now[key] + (goal - now[key]) * (1 - Math.exp(-dt / seconds)));
      const flow = dt > 0.001 && !jump;
      const speed = ease("speed", flow ? clamp((m - before) / dt, 0, 30) : now.speed ?? 0, 0.4);
      const work = ease("work", flow ? smoothstep((phase - turned) / dt, 1, 5) : jump ? 1 : now.work, 0.3);
      before = m;
      turned = phase;
      clock += dt;
      // Small irregular movements, never quite repeated.
      const drift = (rate, k) => 0.6 * Math.sin(clock * rate + k) + 0.4 * Math.sin(clock * rate * 1.73 + 2.1 * k);
      const hard = ease("hard", clamp(effort, 0, 1.6), 1), climb = ease("climb", smoothstep(slope, 0.01, 0.12), 0.8);
      const tuck = ease("tuck", smoothstep(-slope, 0.01, 0.05) * smoothstep(speed, 5, 9), 1.2);
      rise = jump ? +stand : clamp(rise + (stand ? dt / 0.85 : -dt / 1.05), 0, 1);
      const up = smoothstep(rise, 0, 1), strain = smoothstep(hard, 0.75, 1.3);

      // The right leg pushes from the top (phase = pi) and hardest a little past the horizontal.
      const push = -Math.sin(phase - 0.25) * work, bob = Math.cos(2 * phase - 0.35) * work;
      // Out of the saddle the arms pull the bicycle away from the leg that pushes.
      const tilt = bones[BIKE].makeRotationZ(push * lerp(0.004 + 0.012 * strain, 0.085 + 0.05 * strain, up));
      const steer = ease("steer", clamp(bend / 4, -0.35, 0.35), 0.25) + 0.012 * push * up + 0.006 * drift(1.3, 1) * smoothstep(8 - speed, 0, 5);
      const bars = bones[STEER].makeTranslation(...pivot).multiply(spin.makeRotationAxis(axis, steer)).multiply(shift.makeTranslation(-pivot.x, -pivot.y, -pivot.z)).premultiply(tilt);
      bones[FRONT].makeRotationX(-m / RADIUS).setPosition(0, RADIUS, WHEELS[0]).premultiply(bars);
      bones[REAR].makeRotationX(-m / RADIUS).setPosition(0, RADIUS, WHEELS[1]).premultiply(tilt);
      bones[CRANK].makeRotationX(-phase).setPosition(...BB).premultiply(tilt);
      // Balance in the bends against speed, as physics asks for.
      parent.rotation.z = ease("lean", clamp(Math.atan((speed * speed * bend) / 4 / 9.81), -0.4, 0.4), 0.3);

      // Feet: the heel drops while pushing and rises on the way back.
      const ankles = [0, 1].map((k) => {
        const s = k ? 1 : -1, top = phase - k * Math.PI; // Angle past the top of this pedal's circle.
        const drop = lerp(-0.3 + 0.15 * Math.sin(top) * work + 0.04 * Math.cos(top), -0.46 + 0.13 * Math.sin(top) + 0.12 * Math.cos(top), up);
        const pedal = V(s * 0.108, BB[1] - s * 0.17 * Math.cos(phase), BB[2] + s * 0.17 * Math.sin(phase)).applyMatrix4(tilt);
        const foot = bones[FOOT[k]].makeRotationFromEuler(euler.set(drop, -s * 0.05, 0)).setPosition(pedal).multiply(shift.makeTranslation(0, 0.0965, 0.095));
        return V().setFromMatrixPosition(foot);
      });

      // Seated, the hips belong to the saddle. Standing, they hang over the cranks and rise with each stroke.
      const hip = V(0, 1.078 + 0.003 * strain * bob, 0.19 - 0.03 * climb * strain - 0.012 * tuck).applyMatrix4(tilt);
      hip.lerp(V(0.03 * push, 1.1 + 0.015 * bob, -0.005 + 0.01 * Math.sin(2 * phase) * work - 0.03 * strain), up);
      // One hand after the other goes to the hoods, the tops or the drops.
      const lazy = climb * 0.9 + 0.8 * drift(0.09, 3 + seed) > 0.5 && steer * steer < 0.02;
      const goal = rise > 0 || stand ? 1 : tuck > 0.5 ? 2 : lazy && !tuck ? 0 : 1;
      for (const k of [0, 1]) {
        const other = grip[1 - k], turn = jump || stand || (k ? Math.abs(other - goal) < 0.4 : true);
        if (jump) grip[k] = goal;
        else if (turn) grip[k] += clamp(goal - grip[k], -dt / 0.45, dt / 0.45);
      }
      const hold = grip.map((g) => Math.floor(g) + smoothstep(g % 1, 0, 1)), held = (hold[0] + hold[1]) / 2;
      const bends = [0, 1, 2].map((i) => lerp(lerp(BENDS[Math.min(1, Math.floor(held))][i], BENDS[Math.min(1, Math.floor(held)) + 1][i], held - Math.min(1, Math.floor(held))), RISEN[i], up)
        + [0.04, 0.03, 0.03][i] * strain * (1 - up));
      const rock = lerp(0.012 + 0.03 * strain, 0.06, up), breath = Math.sin(clock * lerp(1.7, 4.2, clamp(hard, 0, 1)) + seed);
      // The hip of the leg that pushes goes down and forward.
      const roll = -rock * Math.cos(phase - 0.5) * work, yaw = 0.8 * rock * push;
      const pelvis = bones[PELVIS].makeRotationFromEuler(euler.set(-bends[0] - 0.012 * bob * up, yaw, roll + 0.35 * push * 0.085 * up)).setPosition(hip);
      // Never lift a foot off its pedal: sink the hips when a leg runs out of length.
      let sink = 0;
      for (const k of [0, 1]) {
        const socket = LINK.hip[k].clone().applyMatrix4(pelvis), flat = Math.hypot(socket.x - ankles[k].x, socket.z - ankles[k].z), most = (LEG[0] + LEG[1]) * 0.99;
        sink = Math.max(sink, Math.log1p(Math.exp((socket.y - ankles[k].y - Math.sqrt(most * most - flat * flat)) * 150)) / 150);
      }
      pelvis.elements[13] -= sink;
      hang(WAIST, PELVIS, LINK.waist, -bends[1], -0.6 * yaw, -0.7 * roll);
      const chest = hang(CHEST, WAIST, LINK.chest, -bends[2] - 0.01 * breath, -0.9 * yaw, -0.8 * roll - 0.018 * push * up);

      // Eyes on the road whatever the back does. The head drops as the effort grows.
      const pitch = bends[0] + bends[1] + bends[2], nod = lerp(0.2, 0.14, up) + 0.13 * strain - 0.03 * climb - 0.1 * tuck + 0.02 * bob * (strain + up) + 0.03 * drift(0.37, 5);
      const look = 0.05 * drift(0.31, 1 + seed) + clamp(bend * 0.5, -0.3, 0.3);
      hang(NECK, CHEST, LINK.neck, (pitch - nod) * 0.42, look * 0.4, 0);
      const crown = V(...LINK.head).applyMatrix4(bones[NECK]);
      bones[HEAD].makeRotationFromEuler(euler.set(-nod, look, -0.6 * parent.rotation.z - 0.02 * push * up)).setPosition(crown);

      for (const k of [0, 1]) {
        const s = k ? 1 : -1, g = hold[k], side = V(s, 1, 1);
        const wrist = between(GRIPS, "wrist", g).multiply(side).applyMatrix4(bars);
        wrist.y += 0.035 * Math.sin(Math.PI * (g % 1)); // Over the bar when it changes place.
        const reach = (ARM[0] + ARM[1]) * 0.975;
        hang(CLAVICLE[k], CHEST, LINK.clavicle[k], 0, s * (0.2 + 0.1 * tuck), s * (0.04 + 0.03 * strain + 0.02 * breath * strain));
        let shoulder = LINK.shoulder[k].clone().applyMatrix4(bones[CLAVICLE[k]]);
        // The shoulder blade follows an arm that is nearly straight.
        const short = shoulder.distanceTo(wrist) - reach, pull = Math.log1p(Math.exp(short * 120)) / 120;
        const drag = wrist.clone().sub(shoulder).setLength(pull);
        bones[CLAVICLE[k]].premultiply(shift.makeTranslation(...drag));
        shoulder.add(drag);
        const out = between(GRIPS, "elbow", g).lerp(V(0.75, -0.55, 0.4), up).multiply(side);
        const elbow = hinge(shoulder, wrist, ARM, out);
        const fold = wrist.clone().sub(elbow).normalize().add(shoulder.clone().sub(elbow).normalize());
        if (fold.lengthSq() < 0.01) fold.copy(out).negate();
        limb(bones[UPPER[k]], shoulder, elbow, fold);
        limb(bones[FORE[k]], elbow, wrist, fold);
        const back = between(GRIPS, "back", g).multiply(side).transformDirection(bars), ahead = between(GRIPS, "ahead", g).multiply(side).transformDirection(bars);
        limb(bones[HAND[k]], wrist, wrist.clone().sub(back), ahead);

        const socket = LINK.hip[k].clone().applyMatrix4(pelvis), ankle = ankles[k];
        // Knees brush the frame going down and open a little at the top.
        const open = 0.02 + 0.05 * Math.max(0, Math.cos(phase - k * Math.PI)) + 0.05 * up;
        const knee = hinge(socket, ankle, LEG, V(s * open, 0.3, -1));
        limb(bones[THIGH[k]], socket, knee, V(0, 0.3, -1));
        limb(bones[SHIN[k]], knee, ankle, V(0, 0.3, -1));
      }
      const swell = 1 + (0.006 + 0.008 * strain) * breath;
      chest.scale(V(swell, 1, swell));
      for (let i = FIRST; i < BONES; i++) bones[i].multiply(inverse[i - FIRST]);
      parent.updateMatrixWorld();
      dark.matrix.copy(parent.matrixWorld);
      dark.matrixWorldNeedsUpdate = true;
    }
    // 0 hidden, 1 solid. In between, a ghost dissolves in a fine pattern.
    animate.fade = (value) => {
      opacity.value = value;
      figure.visible = ground.visible = value > 0;
      dark.visible = value > 0.5;
    };
    animate.dispose = () => {
      parent.remove(figure, ground);
      dark.removeFromParent();
      art.value.dispose();
      for (const o of [material, ground.material, dark.material]) o.dispose();
    };
    return animate;
  }
  return {
    join,
    dispose() {
      geometry.dispose();
      carpet.dispose();
      caster.dispose();
    },
  };
}
