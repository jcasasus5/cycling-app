import { contactOffset } from "./framing.js";
import * as T from "./three/three.module.min.js";
import { rider } from "./rider.js?v=2";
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

// Derive the downhill side from the terrain beyond the road cut.
function roadside(world, route, at, forward, rock, data, half, label) {
  const box = new T.BoxGeometry();
  const stone = new T.DodecahedronGeometry(1, 1);
  // Perturb matching vertices equally, keeping each stone watertight.
  const corners = stone.attributes.position;
  for (let i = 0; i < corners.count; i++) {
    const p = V().fromBufferAttribute(corners, i);
    p.multiplyScalar(0.84 + 0.19 * Math.sin(13 * p.x + 7 * p.z + 8 * p.y));
    corners.setXYZ(i, ...p);
  }
  stone.computeVertexNormals();
  const blade = new T.BufferGeometry();
  const blades = [];
  for (let i = 0; i < 18; i++) {
    const x = rand(i + 9) - 0.5,
      z = rand(i + 87) - 0.5;
    blades.push(
      x,
      0,
      z,
      x + 0.06,
      0,
      z + 0.04,
      x + rand(i + 1) * 0.52 - 0.26,
      0.4 + rand(i + 2),
      z + 0.25,
    );
  }
  blade.setAttribute("position", new T.Float32BufferAttribute(blades, 3));
  blade.computeVertexNormals();
  const metal = new T.MeshStandardMaterial({
    roughness: 0.54,
    metalness: 0.18,
  });
  const granite = new T.MeshStandardMaterial({
    map: rock,
    roughness: 1,
    flatShading: true,
  });
  const meadow = new T.MeshLambertMaterial({ side: T.DoubleSide });
  const dummy = new T.Object3D();
  const sections = [];
  const materials = [metal, granite, meadow, granite];
  const geometries = [box, stone, blade, box];
  const end = (route.length - 1) * 5;
  const post = new T.CylinderGeometry(0.035, 0.035, 1.55, 8);
  const panel = new T.PlaneGeometry(0.82, 0.93);
  function marker(d, chunk) {
    const dir = forward(d);
    const p = at(d).addScaledVector(
      dir.clone().cross(up).normalize(),
      half(d) + 0.49,
    );
    const pole = new T.Mesh(post, metal);
    pole.position.copy(p).y += 0.56;
    pole.castShadow = true;
    const canvas = document.createElement("canvas");
    canvas.width = 224;
    canvas.height = 256;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#144942";
    ctx.fillRect(0, 0, 224, 256);
    ctx.fillStyle = "#fffce9";
    ctx.fillRect(6, 63, 212, 187);
    ctx.textAlign = "center";
    ctx.font = "bold 34px system-ui";
    ctx.fillText(label, 112, 45, 208);
    ctx.fillStyle = "#183938";
    ctx.font = "bold 70px system-ui";
    ctx.fillText(d / 1000 + " km", 112, 147);
    const next = Math.min(end, d + 1000);
    const grade = (100 * (at(next).y - at(d).y)) / (next - d);
    ctx.font = "bold 44px system-ui";
    ctx.fillText(grade.toFixed(1) + " %", 112, 218);
    const map = new T.CanvasTexture(canvas);
    map.colorSpace = T.SRGBColorSpace;
    const face = new T.Mesh(panel, new T.MeshStandardMaterial({ map }));
    face.position.copy(p).y += 1.46;
    face.lookAt(at(d - 5).add(V(0, 1.5, 0)));
    chunk.add(face, pole);
  }
  for (let start = 0; start < end; start += 100) {
    const chunk = new T.Group();
    const batches = [[], [], [], []];
    if (start % 1000 === 0) marker(start, chunk);
    function put(type, p, w, h, l, color, angle = 0, tilt = 0) {
      dummy.position.copy(p);
      dummy.scale.set(w, h, l);
      dummy.rotation.set(tilt, angle, 0, "YXZ");
      dummy.updateMatrix();
      batches[type].push([dummy.matrix.clone(), new T.Color(color)]);
    }
    for (const s of [-1, 1]) {
      function offset(d, x, h) {
        const p = at(d).addScaledVector(
          forward(d).cross(up).normalize(),
          s * (x + half(d) - 2.85),
        );
        p.y += h;
        return p;
      }
      for (let d = start; d < Math.min(end, start + 100); d += 2.5) {
        const seed = d * 2 + s * 539;
        const row = data.rows[Math.floor(d / 5)],
          side = s < 0 ? 2 : 7;
        const rise = row[side] / 10,
          kind = row[side + 1],
          covered = row[1] < 0;
        const bank = rise > 3.5;
        const rail = kind === 1 || (!kind && (rise < -3.2 || row[1] > 0));
        function beam(x, y, w, h, color, type = 0) {
          const a = offset(d, x, y),
            b = offset(d + 2.5, x, y),
            v = b.clone().sub(a);
          put(
            type,
            a.lerp(b, 0.5),
            w,
            h,
            v.length() + 0.085,
            color,
            Math.atan2(v.x, v.z),
            -Math.asin(v.y / v.length()),
          );
        }
        if (covered) {
          if (s === 1)
            beam(2.85 - half(d), 5.35, half(d) * 2 + 2, 0.65, 0x93938a);
          if (row[1] === -1 || rise >= row[s < 0 ? 7 : 2] / 10)
            beam(3.43, 2.38, 0.54, 5.55, 0x83827a);
          else if (d % 5 === 0)
            put(0, offset(d, 3.35, 2.4), 0.52, 5.6, 0.52, 0xa19886);
          continue;
        }
        if (row[12] && !kind && !row[1]) {
          beam(3.75, -0.24, 1.77, 0.67, 0xb7b2a7);
          continue;
        }
        if (kind === 2) {
          const h = Math.max(1.3, Math.min(3, rise * 0.37));
          beam(3.52, h / 2 - 0.28, 0.65, h + 0.6, 0xa29983, 3);
          beam(3.52, h + 0.05, 0.74, 0.15, 0x9b998e);
        }
        if (rail) {
          const a = offset(d, 3.13, 0.66),
            b = offset(d + 2.5, 3.13, 0.66);
          const tangent = b.clone().sub(a);
          const angle = Math.atan2(tangent.x, tangent.z);
          const tilt = -Math.asin(tangent.y / tangent.length());
          const center = a.clone().lerp(b, 0.5);
          put(
            0,
            center,
            0.085,
            0.24,
            tangent.length() + 0.045,
            0xa3ada9,
            angle,
            tilt,
          );
          for (const y of [-0.085, 0.085])
            put(
              0,
              center.clone().add(V(0, y, 0)),
              0.128,
              0.045,
              tangent.length() + 0.06,
              0xd3d9d4,
              angle,
              tilt,
            );
          put(0, offset(d, 3.24, 0.31), 0.105, 0.86, 0.12, 0x737d78, angle);
          if (d % 10 === 0)
            put(
              0,
              offset(d, 3.12, 0.85),
              0.11,
              0.12,
              0.07,
              s > 0 ? 0xffab29 : 0xeeeecc,
              angle,
            );
        }
        if (
          !kind &&
          ((bank && rand(seed + 13) < 0.52) || rand(seed + 21) < 0.07)
        ) {
          const size = bank
            ? 0.7 + rand(seed + 7) * 1.5
            : 0.23 + rand(seed + 1) * 0.48;
          put(
            1,
            offset(d, 4.1 + size, -0.45),
            size,
            size * (1 + rand(seed + 4)),
            size * 1.35,
            [0xbdb7a4, 0xe3e0cf, 0xaca99b][Math.floor(rand(seed + 6) * 3)],
            rand(seed) * 6,
            rand(seed + 12),
          );
        }
        for (let i = 0; i < 5; i++) {
          const n = seed * 13 + i,
            x = 3.12 + rand(n + 78) * 1.85;
          put(
            2,
            offset(d + rand(n + 24) * 2.5, x, -0.31 * (x - 2.85) - 0.03),
            0.55,
            0.1 + rand(n + 232) * 0.37,
            0.64,
            [0x718232, 0x98a852, 0xb6ac5a, 0x586629][
              Math.floor(rand(n + 14) * 4)
            ],
            n * 2,
          );
        }
      }
    }
    batches.forEach((items, i) => {
      if (!items.length) return;
      const inst = new T.InstancedMesh(
        geometries[i],
        materials[i],
        items.length,
      );
      items.forEach(([matrix, color], k) => {
        inst.setMatrixAt(k, matrix);
        inst.setColorAt(k, color);
      });
      inst.castShadow = i !== 2;
      inst.receiveShadow = true;
      chunk.add(inst);
    });
    chunk.visible = false;
    world.add(chunk);
    sections.push(chunk);
  }
  let previous = -1;
  return (m) => {
    const current = Math.floor(m / 100);
    if (previous === current) return;
    previous = current;
    sections.forEach(
      (o, i) => (o.visible = i >= current - 1 && i <= current + 3),
    );
  };
}

async function landscape(world, points, mode) {
  const climb = typeof mode === "object" ? mode : null;
  const fr = climb ? climb.fr : mode;
  const id = climb?.id || (fr ? "portalet" : "angliru");
  const prefix = id === "angliru" ? "" : id + "-";
  const loader = new T.TextureLoader();
  const [grass, asphalt, sky, rock, ortho, buffer, ridges, data] =
    await Promise.all([
      ...[
        "aerial_grass_rock",
        "aerial_asphalt_01",
        "sky",
        "rock_face_03",
        prefix ? prefix + "ortho" : "angliru-pnoa",
      ].map((name) => loader.loadAsync("/static/lab/assets/" + name + ".jpg")),
      ...["terrain", "ridges"].map((name) =>
        fetch("/static/lab/assets/" + prefix + name + ".bin").then((r) =>
          r.arrayBuffer(),
        ),
      ),
      fetch("/static/lab/" + id + "-scene.json").then((r) => r.json()),
    ]);
  for (const tex of [grass, asphalt, sky, rock, ortho]) {
    tex.colorSpace = T.SRGBColorSpace;
    tex.wrapS = tex.wrapT = T.RepeatWrapping;
    tex.anisotropy = 4;
  }
  sky.mapping = T.EquirectangularReflectionMapping;
  world.background = sky;
  world.fog = new T.FogExp2(0xc0d4e1, 0.00054);
  const project = (x, y, z) =>
    V((x - points[0][0]) * 81200, z, (points[0][1] - y) * 111100);
  const route = points.map((p) => project(...p));
  const spline = new T.CatmullRomCurve3(route);
  const end = (route.length - 1) * 5;
  function at(m) {
    if (m >= 0 && m <= end) return spline.getPoint(m / end);
    const i = T.MathUtils.clamp(Math.floor(m / 5), 0, route.length - 2);
    return route[i].clone().lerp(route[i + 1], m / 5 - i);
  }
  const forward = (m) =>
    at(m + 2.5)
      .sub(at(m - 2.5))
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
    return o.material;
  }
  const heights = new Int16Array(buffer);
  const [west, north, width, height, nx, ny, stride, step] =
    data.grid ||
    (fr
      ? [-0.46, 43, 0.1, 0.21, 512, 1024, 1, 4]
      : [-5.96, 43.26, 0.08, 0.05, 888, 555, 2, 2]);
  if (heights.length !== nx * ny || data.rows.length !== points.length)
    throw Error("Datos incompletos");
  const positions = [],
    uv = [],
    faces = [],
    cols = nx / stride;
  for (let j = 0; j < ny; j += stride)
    for (let i = 0; i < nx; i += stride) {
      const u = (i + 0.5 / step) / nx,
        v = (j + 0.5 / step) / ny,
        k = positions.length / 3;
      positions.push(
        ...project(
          west + width * u,
          north - height * v,
          heights[j * nx + i] / 10,
        ),
      );
      uv.push(u, 1 - v);
      if (j && i) faces.push(k - cols - 1, k - 1, k, k - cols - 1, k, k - cols);
    }
  const slopes = surface(positions, uv, faces, { map: ortho });
  // The orthophoto resolves pastures and woodland at landscape scale.
  // Blend in ground detail near the camera, with rock on steep faces.
  slopes.onBeforeCompile = (shader) => {
    shader.uniforms.meadowMap = { value: grass };
    shader.uniforms.stoneMap = { value: rock };
    shader.vertexShader =
      "varying vec3 slopePosition;\n" +
      shader.vertexShader.replace(
        "#include <begin_vertex>",
        "#include <begin_vertex>\n slopePosition = position;",
      );
    shader.fragmentShader =
      `
      varying vec3 slopePosition;
      uniform sampler2D meadowMap;
      uniform sampler2D stoneMap;
    ` +
      shader.fragmentShader.replace(
        "#include <map_fragment>",
        `
      #include <map_fragment>
      vec3 n = normalize(cross(dFdx(slopePosition), dFdy(slopePosition)));
      vec2 uvDetail = (slopePosition.xz + slopePosition.y * vec2(.37,.19)) / 6.;
      vec3 field = texture2D(meadowMap,uvDetail).rgb * vec3(.79,1.08,.72);
      vec3 cliff = texture2D(stoneMap,uvDetail*0.52).rgb;
      vec3 terrain = mix(cliff,field,smoothstep(.57,.89,abs(n.y)));
      float dist = distance(slopePosition, cameraPosition);
      diffuseColor.rgb = mix(terrain,diffuseColor.rgb,smoothstep(12.,165.,dist));
    `,
      );
  };
  const ground = (p) => {
    const x =
        (((p.x / 81200 + points[0][0] - west) * nx) / width - 0.5 / step) /
        stride,
      y =
        (((north + p.z / 111100 - points[0][1]) * ny) / height - 0.5 / step) /
        stride;
    const i = Math.floor(x),
      j = Math.floor(y),
      a = x - i,
      b = y - j,
      k = (j * nx + i) * stride;
    return (
      (heights[k] * (1 - Math.max(a, b)) +
        heights[k + stride] * Math.max(a - b, 0) +
        heights[k + nx * stride] * Math.max(b - a, 0) +
        heights[k + (nx + 1) * stride] * Math.min(a, b)) /
      10
    );
  };
  const outer = new Int16Array(ridges),
    far = [],
    farUV = [],
    triangles = [],
    count = data.grid || fr ? 360 : 296;
  for (let j = 0; j < (data.grid || fr ? 400 : 185); j++)
    for (let i = 0; i < count; i++) {
      const k = j * count + i,
        lon = data.grid
          ? west - 0.12 + ((width + 0.24) * i) / 359
          : fr
            ? -0.61 + (0.4 * i) / 359
            : -6.12 + ((6 * i + 0.5) * 0.4) / 1776,
        lat = data.grid
          ? north + 0.12 - ((height + 0.24) * j) / 399
          : fr
            ? 43.09 - (0.4 * j) / 399
            : 43.36 - ((6 * j + 0.5) * 0.25) / 1110;
      const inside = Math.min(
        (lon - west) * 81200,
        (west + width - lon) * 81200,
        (lat - north + height) * 111100,
        (north - lat) * 111100,
      );
      far.push(
        ...project(
          lon,
          lat,
          outer[k] - Math.min(500, Math.max(0, inside) * 0.65) - 20,
        ),
      );
      farUV.push(i / 6, j / 6);
      if (i && j && inside < 520)
        triangles.push(k - count - 1, k - 1, k, k - count - 1, k, k - count);
    }
  surface(far, farUV, triangles, { map: grass, color: 0x688775 });
  const half = (d) => {
    const f = T.MathUtils.clamp(d / 5, 0, route.length - 1),
      i = Math.floor(f);
    return (
      T.MathUtils.lerp(
        data.rows[i][0],
        data.rows[Math.min(i + 1, route.length - 1)][0],
        f - i,
      ) / 200
    );
  };
  const updateScenery = roadside(
    world,
    route,
    at,
    forward,
    rock,
    data,
    half,
    (climb?.name || id).toUpperCase(),
  );
  // Extend and taper the verge into the sampled terrain.
  for (const [a, b, map, color, height] of [
    ...(fr || climb?.id === "navacerrada"
      ? [[-0.06, 0.06, null, 0xeee9d9, 0.022]]
      : []),
    [-10, -3, grass, 0xb7d79a, 0],
    [-3, -2.85, rock, 0xb7ac94, 0],
    [2.85, 3, rock, 0xb7ac94, 0],
    [3, 10, grass, 0xb7d79a, 0],
    [-2.85, 2.85, asphalt, 0x999c9b, 0],
    [-2.7, -2.62, null, 0xd3cdb3, 0.018],
    [2.62, 2.7, null, 0xd3cdb3, 0.018],
  ]) {
    const pos = [],
      uv = [],
      tri = [];
    for (let d = -15; d <= route.length * 5 + 25; d += 1.25) {
      const right = forward(d).cross(up).normalize(),
        k = pos.length / 3;
      for (const x of [a, b]) {
        const p = at(d).addScaledVector(
          right,
          Math.abs(x) < 1 ? x : x + Math.sign(x) * (half(d) - 2.85),
        );
        const row =
          data.rows[
            T.MathUtils.clamp(Math.floor(d / 5), 0, data.rows.length - 1)
          ];
        const slope = row[12]
          ? 0
          : T.MathUtils.clamp(row[x < 0 ? 2 : 7] / 26, -2.4, 4);
        pos.push(p.x, p.y + height + (Math.abs(x) > 4 ? slope : 0), p.z);
        uv.push(x / 5, d / 5);
      }
      if (k && (Math.abs(a) > 1 || d % 12 < 4))
        tri.push(k - 2, k - 1, k, k - 1, k + 1, k);
    }
    surface(pos, uv, tri, {
      map,
      color,
      ...(map === asphalt
        ? { bumpMap: asphalt, bumpScale: 0.012, roughness: 0.88 }
        : {}),
    });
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
  const trunkGeometry = new T.CylinderGeometry(0.6, 1, 1, 7),
    crownGeometry = new T.PlaneGeometry(),
    foliage = canopy();
  for (let start = 0; start < route.length * 5; start += 400) {
    const trunks = [],
      leaves = [];
    for (let d = start; d < Math.min(start + 400, route.length * 5); d += 5) {
      const side = forward(d).cross(up).normalize();
      for (const s of [-1, 1]) {
        const seed = d + s,
          p = at(d);
        const row = data.rows[d / 5];
        if (row[1] < 0) continue;
        for (let layer = 0; layer < 3; layer++) {
          const size = row[(s < 0 ? 4 : 9) + layer];
          if (!size || (layer > 0 && d % 10)) continue;
          const root = p.clone().addScaledVector(side, s * [8, 17, 29][layer]);
          root.y =
            layer === 0
              ? p.y +
                (row[12]
                  ? 0
                  : T.MathUtils.clamp(row[s < 0 ? 2 : 7] / 26, -2.4, 4) *
                    0.68) -
                0.5
              : ground(root) - 0.6;
          trunks.push([
            root.clone().add(V(0, size * 0.35, 0)),
            0.19,
            size * 0.8,
            0.19,
            0x49392b,
          ]);
          for (let i = 0; i < 3; i++) {
            const r = size * (0.52 + rand(seed + i) * 0.26);
            leaves.push([
              root
                .clone()
                .add(
                  V(
                    Math.cos(i * 4) * size * 0.19,
                    size * (0.59 + 0.44 * rand(seed + i)),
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
    }
    if (!trunks.length) continue;
    batch(trunkGeometry, trunks);
    batch(crownGeometry, leaves, {
      map: foliage,
      alphaTest: 0.42,
      side: T.DoubleSide,
    });
  }
  landmarks(world, data, project, at, forward, half, fr);
  return { at, forward, updateScenery, half, rows: data.rows };
}
export async function scene(host, points, video, fr = false, weather) {
  const renderer = new T.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(1.5, devicePixelRatio));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFSoftShadowMap;
  host.append(renderer.domElement);
  const world = new T.Scene(),
    camera = new T.PerspectiveCamera(47, 1, 0.08, 18000),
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
  const animate = rider(group, !video);
  // Contact shadows at the tyres stay sharp even when the sun shadow map
  // is scaled for a wide bend.
  if (!video) {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 64;
    const ctx = canvas.getContext("2d");
    const gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    gradient.addColorStop(0, "rgba(10,14,18,.84)");
    gradient.addColorStop(1, "rgba(10,14,18,0)");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, 64, 64);
    const mat = new T.MeshBasicMaterial({
      map: new T.CanvasTexture(canvas),
      transparent: true,
      depthWrite: false,
    });
    for (const z of [0.5, -0.51]) {
      const shadow = new T.Mesh(new T.PlaneGeometry(0.21, 0.48), mat);
      shadow.rotation.x = -Math.PI / 2;
      shadow.position.set(0, 0.012, z);
      group.add(shadow);
    }
  }
  const route = video ? null : await landscape(world, points, fr);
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
    route?.updateScenery(m);
    group.position.copy(p);
    let look = dir;
    if (route) {
      const right = dir.clone().cross(up).normalize();
      group.position.addScaledVector(right, route.half(m) * 0.48);
      p.copy(group.position);
      look = route
        .at(m + 6)
        .sub(route.at(m - 6))
        .normalize();
      const bend = route.forward(m - 2).cross(route.forward(m + 2)).y;
      group.rotation.z = T.MathUtils.clamp(bend * 0.15, -0.115, 0.115);
    }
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
    animate(phase, m, dir.y);
    sun.target.position.copy(p);
    const evening = weather?.value === "evening",
      mist = weather?.value === "mist";
    sun.position
      .copy(p)
      .add(video ? V(-18, 26, -9) : evening ? V(-26, 15, 12) : V(24, 30, 11));
    if (route) {
      const covered =
        route.rows[Math.min(route.rows.length - 1, Math.floor(m / 5))][1] < 0;
      sun.intensity = covered ? 0.25 : mist ? 0.7 : evening ? 1.95 : 2.25;
      sun.color.set(evening ? 0xffbe83 : 0xffedcd);
      world.fog.density = mist ? 0.004 : evening ? 0.00042 : 0.00029;
      world.backgroundIntensity = mist ? 0.74 : evening ? 0.68 : 1;
    }
    camera.position
      .copy(p)
      .addScaledVector(look, video ? -6.5 : -5.15)
      .addScaledVector(up, video ? 1.55 : 1.65);
    camera.lookAt(
      p
        .clone()
        .addScaledVector(look, 3)
        .addScaledVector(up, video ? 1.18 : 0.95),
    );
    renderer.render(world, camera);
  };
}

// Batch facades, roofs and windows using the mapped footprint of each building.
function landmarks(world, data, project, at, forward, half, fr) {
  const vertices = [],
    colors = [];
  function triangle(a, b, c, color) {
    vertices.push(...a, ...b, ...c);
    const rgb = new T.Color(color);
    colors.push(...rgb, ...rgb, ...rgb);
  }
  function quad(a, b, c, d, color) {
    triangle(a, b, c, color);
    triangle(a, c, d, color);
  }
  for (const [h, base, ring] of data.buildings) {
    const eaves = ring.map(([x, y]) => project(x, y, base + h));
    const apex = eaves
      .reduce((p, q) => p.add(q), V())
      .divideScalar(eaves.length)
      .add(V(0, 2, 0));
    const plaster = [0xd9ccb4, 0xe6dfcf, 0xbfb5a4, 0xeed4b7][
      Math.floor(rand(base + h) * 4)
    ];
    eaves.forEach((a, i) => {
      const b = eaves[(i + 1) % eaves.length],
        down = V(0, -h - 8, 0);
      quad(a, b, b.clone().add(down), a.clone().add(down), plaster);
      triangle(a, b, apex, fr ? 0x454a52 : 0x934730);
      const edge = b.clone().sub(a),
        len = edge.length();
      const n = edge.clone().cross(up).normalize().multiplyScalar(0.04);
      for (let x = 1.6; x < len - 0.6; x += 3.2)
        for (let y = 1; y < h - 0.8; y += 3) {
          const start = a
            .clone()
            .addScaledVector(edge, (x - 0.5) / len)
            .add(V(0, -y, 0));
          for (const side of [-1, 1]) {
            const p = start.clone().addScaledVector(n, side),
              q = p.clone().addScaledVector(edge, 1 / len);
            quad(
              p,
              q,
              q.clone().add(V(0, -1.35, 0)),
              p.clone().add(V(0, -1.35, 0)),
              0x33414a,
            );
          }
        }
    });
  }
  for (const [height, ring] of data.water) {
    const p = ring.map(([x, y]) => project(x, y, height + 0.35));
    for (const [a, b, c] of T.ShapeUtils.triangulateShape(
      p.map((v) => new T.Vector2(v.x, v.z)),
      [],
    ))
      triangle(p[a], p[b], p[c], 0x367f86);
  }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute("position", new T.Float32BufferAttribute(vertices, 3));
  geometry.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  const mesh = new T.Mesh(
    geometry,
    new T.MeshStandardMaterial({ vertexColors: true, side: T.DoubleSide }),
  );
  mesh.castShadow = mesh.receiveShadow = true;
  world.add(mesh);
  for (const [d, label] of data.signs) {
    const dir = forward(d),
      right = dir.clone().cross(up).normalize();
    if (label === "grid") {
      for (let i = 0; i < 12; i++) {
        const bar = new T.Mesh(
          new T.BoxGeometry(half(d) * 2, 0.024, 0.085),
          new T.MeshStandardMaterial({ color: 0x393e40 }),
        );
        bar.position.copy(at(d + i * 0.13)).y += 0.02;
        bar.lookAt(at(d + i * 0.13 + 1));
        world.add(bar);
      }
      continue;
    }
    const p = at(d).addScaledVector(right, half(d) + 0.55);
    const pole = new T.Mesh(
      new T.CylinderGeometry(0.04, 0.04, 2, 6),
      new T.MeshStandardMaterial({ color: 0x888888 }),
    );
    pole.position.copy(p).y += 0.8;
    const canvas = document.createElement("canvas"),
      town = label === "Gabas";
    canvas.width = town ? 512 : 256;
    canvas.height = 256;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.strokeStyle = "#bf2424";
    ctx.lineWidth = 19;
    ctx.beginPath();
    if (town) ctx.rect(12, 12, 488, 232);
    else if (label === "!") {
      ctx.moveTo(128, 18);
      ctx.lineTo(239, 234);
      ctx.lineTo(17, 234);
      ctx.closePath();
    } else ctx.arc(128, 128, 115, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = "#191919";
    ctx.font = "bold 130px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText(
      label.toUpperCase(),
      canvas.width / 2,
      label === "!" ? 208 : 174,
      456,
    );
    const map = new T.CanvasTexture(canvas);
    map.colorSpace = T.SRGBColorSpace;
    const face = new T.Mesh(
      new T.PlaneGeometry(town ? 1.7 : 0.85, 0.85),
      new T.MeshStandardMaterial({ map, alphaTest: 0.5 }),
    );
    face.position.copy(p).y += 1.8;
    face.lookAt(face.position.clone().sub(dir));
    world.add(pole, face);
  }
}
