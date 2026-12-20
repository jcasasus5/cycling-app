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
function roadside(world, route, at, forward, ground, rock) {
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
  const materials = [metal, granite, meadow];
  const geometries = [box, stone, blade];
  const end = (route.length - 1) * 5;
  const post = new T.CylinderGeometry(0.035, 0.035, 1.55, 8);
  const panel = new T.PlaneGeometry(0.82, 0.93);
  function marker(d, chunk) {
    const dir = forward(d);
    const p = at(d).addScaledVector(dir.clone().cross(up).normalize(), 3.34);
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
    ctx.fillText("ANGLIRU", 112, 45);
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
    const batches = [[], [], []];
    if (start % 1000 === 0) marker(start, chunk);
    function put(type, p, w, h, l, color, angle = 0, tilt = 0) {
      dummy.position.copy(p);
      dummy.scale.set(w, h, l);
      dummy.rotation.set(tilt, angle, 0, "YXZ");
      dummy.updateMatrix();
      batches[type].push([dummy.matrix.clone(), new T.Color(color)]);
    }
    for (const s of [-1, 1]) {
      const mid = at(start + 50);
      const side = forward(start + 50)
        .cross(up)
        .normalize()
        .multiplyScalar(s);
      const drop = mid.y - ground(mid.clone().addScaledVector(side, 32));
      const bank = drop < -3;
      const rail = drop > 4;
      function offset(d, x, h) {
        const p = at(d).addScaledVector(
          forward(d).cross(up).normalize(),
          s * x,
        );
        p.y += h;
        return p;
      }
      for (let d = start; d < Math.min(end, start + 100); d += 2.5) {
        const seed = d * 2 + s * 539;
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
        if (bank || rand(seed + 21) < 0.2) {
          const size = bank
            ? 0.7 + rand(seed + 7) * 1.5
            : 0.23 + rand(seed + 1) * 0.48;
          put(
            1,
            offset(d, 3.75 + size, -0.65),
            size,
            size * (1 + rand(seed + 4)),
            size * 1.35,
            [0xbdb7a4, 0xe3e0cf, 0xaca99b][Math.floor(rand(seed + 6) * 3)],
            rand(seed) * 6,
            rand(seed + 12),
          );
        }
        for (let i = 0; i < 10; i++) {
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

async function landscape(world, points) {
  const loader = new T.TextureLoader();
  const [grass, asphalt, sky, rock, ortho, buffer, ridges] = await Promise.all([
    ...[
      "aerial_grass_rock",
      "aerial_asphalt_01",
      "sky",
      "rock_face_03",
      "angliru-pnoa",
    ].map((name) => loader.loadAsync("assets/" + name + ".jpg")),
    ...["terrain", "ridges"].map((name) =>
      fetch("assets/" + name + ".bin").then((r) => r.arrayBuffer()),
    ),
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
      uv.push((2 * i + 0.5) / 1776, 1 - (2 * j + 0.5) / 1110);
      if (j && i) faces.push(k - 445, k - 1, k, k - 445, k, k - 444);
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
    const col = Math.round(
      ((p.x / 81200 + points[0][0] + 5.96) * 22200 - 0.5) / 2,
    );
    const row = Math.round(
      ((43.26 + p.z / 111100 - points[0][1]) * 22200 - 0.5) / 2,
    );
    return heights[row * 888 + col] / 10;
  };
  // Extend the skyline beyond the high-resolution DEM. Sink the inner
  // edge where it overlaps, to prevent the distant mesh covering the road.
  const outer = new Int16Array(ridges),
    far = [],
    farUV = [],
    triangles = [];
  for (let j = 0; j < 185; j++)
    for (let i = 0; i < 296; i++) {
      const k = j * 296 + i;
      const lon = -6.12 + ((6 * i + 0.5) * 0.4) / 1776,
        lat = 43.36 - ((6 * j + 0.5) * 0.25) / 1110;
      const inside = Math.min(
        (lon + 5.96) * 81200,
        (-5.88 - lon) * 81200,
        (lat - 43.21) * 111100,
        (43.26 - lat) * 111100,
      );
      const p = project(
        lon,
        lat,
        outer[k] - Math.min(500, Math.max(0, inside) * 0.65) - 20,
      );
      far.push(...p);
      farUV.push(i / 6, j / 6);
      if (i && j && inside < 520)
        triangles.push(k - 297, k - 1, k, k - 297, k, k - 296);
    }
  surface(far, farUV, triangles, { map: grass, color: 0x688775 });
  const updateScenery = roadside(world, route, at, forward, ground, rock);
  // Extend and taper the verge into the sampled terrain.
  for (const [a, b, map, color, height] of [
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
        const p = at(d).addScaledVector(right, x);
        pos.push(p.x, p.y + height - (Math.abs(x) > 4 ? 2.4 : 0), p.z);
        uv.push(x / 5, d / 5);
      }
      if (k) tri.push(k - 2, k - 1, k, k - 1, k + 1, k);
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
  const trunks = [],
    leaves = [],
    markers = [],
    reflectors = [];
  for (let d = 0; d < route.length * 5; d += 5) {
    const side = forward(d).cross(up).normalize();
    for (const s of [-1, 1]) {
      const seed = d + s,
        p = at(d);
      if (d % 55 === 0) {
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
      if (rand(seed) > (p.y > 1150 ? 0.09 : 0.45 + 0.32 * Math.sin(d / 52 + s)))
        continue;
      const root = p
        .addScaledVector(side, s * (5.4 + rand(seed + 2) * 3.8))
        .addScaledVector(forward(d), rand(seed + 18) * 3);
      root.y -= 2.05;
      if (route.some((q) => q.distanceToSquared(root) < 18)) continue;
      const size = p.y > 1150 ? 2 : 4 + rand(seed + 5) * 8;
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
  batch(new T.CylinderGeometry(0.6, 1, 1, 7), trunks);
  batch(new T.PlaneGeometry(), leaves, {
    map: canopy(),
    alphaTest: 0.42,
    side: T.DoubleSide,
  });
  batch(new T.BoxGeometry(), markers);
  batch(new T.BoxGeometry(), reflectors);
  return { at, forward, updateScenery };
}
export async function scene(host, points, video) {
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
    route?.updateScenery(m);
    group.position.copy(p);
    let look = dir;
    if (route) {
      const right = dir.clone().cross(up).normalize();
      group.position.addScaledVector(right, 0.68);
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
    sun.position.copy(p).add(V(-18, 26, -9));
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
