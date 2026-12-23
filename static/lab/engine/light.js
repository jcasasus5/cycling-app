// Sun, sky, haze, shadows and tone curve shared by every material of the climb.
import * as T from "../three/three.module.min.js";

// Azimuth from north and elevation, in degrees. The mountain shadows of morning
// and evening are baked with these angles: keep in step with SUNS in scripts/paisaje.py.
const MOODS = {
  morning: {
    azimuth: 120, elevation: 40, mask: [1, 0, 0],
    sun: [3.5, 3.12, 2.55], sky: [0.8, 0.96, 1.2], ground: [0.42, 0.39, 0.31],
    haze: [0.5, 0.6, 0.76], glow: [0.72, 0.75, 0.8], zenith: [0.09, 0.17, 0.42],
    density: 0.000052, falloff: 1300, exposure: 0.62, clouds: 0.5,
  },
  evening: {
    azimuth: 262, elevation: 20, mask: [0, 1, 0],
    sun: [4.3, 2.75, 1.42], sky: [0.6, 0.68, 0.88], ground: [0.33, 0.27, 0.21],
    haze: [0.46, 0.46, 0.53], glow: [0.95, 0.66, 0.38], zenith: [0.13, 0.26, 0.45],
    density: 0.00008, falloff: 1000, exposure: 0.66, clouds: 0.3,
  },
  mist: {
    azimuth: 120, elevation: 60, mask: [0, 0, 0],
    sun: [0.55, 0.55, 0.55], sky: [1.0, 1.04, 1.1], ground: [0.42, 0.42, 0.4],
    haze: [0.56, 0.58, 0.61], glow: [0.64, 0.65, 0.66], zenith: [0.5, 0.52, 0.56],
    density: 0.0042, falloff: 2500, exposure: 0.62, clouds: 0,
  },
};

export const VERTEX = `
varying vec3 vRel;
varying vec3 vNormal;
void place(vec3 local) {
  vec4 world = modelMatrix * vec4(local, 1.);
  vRel = world.xyz - cameraPosition;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(local, 1.);
}`;

export const FRAGMENT = `
varying vec3 vRel;
varying vec3 vNormal;
uniform vec3 sunDir, sunColor, skyColor, bounceColor, sunMask, haze, glow, zenith;
uniform vec4 landBox;
uniform vec2 fogShape;
uniform float exposure, adapt, clouds, time;
uniform sampler2D lightMap, noiseMap, coverMap;
uniform highp sampler2DShadow sunShadow;
uniform mat4 shadowMatrix;
uniform float shadowOn;

// Aerial photographs already contain sunlight and a bluish or purple veil.
vec3 reflectance(vec3 c) {
  float g = dot(c, vec3(.3, .6, .1));
  c = mix(vec3(g), c, .86) * vec3(1.04, 1., .84);
  c.r = min(c.r, c.g * 1.24);
  c.b = min(c.b, c.g * .84);
  return max(c * .78 / (1. + .55 * g), vec3(.01));
}

vec3 worldPoint() { return vRel + cameraPosition; }
vec2 landUV(vec2 xz) { return (xz - landBox.xy) * landBox.zw; }

// x: direct sun after mountains and drifting clouds. y: visible sky.
vec2 lightAt(vec2 xz) {
  vec2 uv = landUV(xz);
  vec3 baked = texture2D(lightMap, uv).rgb;
  vec2 border = min(uv, 1. - uv);
  float inside = smoothstep(0., .01, min(border.x, border.y));
  baked = mix(vec3(1.), baked, inside);
  float direct = sunMask.x + sunMask.y > 0. ? dot(baked.rg, sunMask.xy) : 1.;
  float cloud = smoothstep(.42, .62, texture2D(noiseMap, xz / 5200. + time * vec2(.0011, .0004)).a);
  return vec2(direct * mix(1., 1. - .62 * cloud, clouds), mix(.35, 1., baked.b));
}

float shadowTaps(vec3 p, float radius) {
  float r = radius / 2048.;
  float s = textureLod(sunShadow, p, 0.) * 2.;
  s += textureLod(sunShadow, p + vec3(r, .4 * r, 0.), 0.);
  s += textureLod(sunShadow, p + vec3(-r, -.4 * r, 0.), 0.);
  s += textureLod(sunShadow, p + vec3(-.4 * r, r, 0.), 0.);
  s += textureLod(sunShadow, p + vec3(.4 * r, -r, 0.), 0.);
  return s / 6.;
}

// Dynamic shadow near the rider. Beyond it, average shade under the canopy.
float castShadow(vec3 n, float canopy) {
  vec4 p = shadowMatrix * vec4(vRel + n * .06, 1.);
  vec2 edge = abs(p.xy * 2. - 1.);
  float fade = smoothstep(.8, .98, max(edge.x, edge.y)) ;
  fade = max(fade, 1. - shadowOn);
  float far = 1. - .72 * canopy;
  if (fade >= 1.) return far;
  // Crowns too high or too far to cast here still dim the wood a little.
  return mix(shadowTaps(p.xyz, 1.6) * (1. - .25 * canopy), far, fade);
}

vec3 ambient(vec3 n) {
  return mix(bounceColor, skyColor, n.y * .5 + .5);
}

vec3 tone(vec3 c) {
  c *= exposure * adapt;
  return clamp(c * (2.51 * c + .03) / (c * (2.43 * c + .59) + .14), 0., 1.);
}

vec3 hazeColor(vec3 dir) {
  float s = max(0., dot(normalize(dir.xz + 1e-5), normalize(sunDir.xz)));
  return mix(haze, glow, s * s * s * (1. - smoothstep(0., .35, abs(dir.y))));
}

// Haze thins out with altitude, so valleys fill up and summits stay crisp.
vec3 hazeAmount(vec3 rel) {
  float d = length(rel), k = rel.y / fogShape.y;
  float slab = abs(k) < .001 ? 1. : (1. - exp(-k)) / k;
  return 1. - exp(-d * fogShape.x * slab * vec3(.72, 1., 1.42));
}

vec3 encode(vec3 c) {
  return mix(c * 12.92, 1.055 * pow(max(c, 0.), vec3(1. / 2.4)) - .055, step(.0031308, c));
}

float grain() {
  return fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))));
}

// Haze is mixed after the tone curve so that it matches the photographic sky.
vec4 finish(vec3 c, float a) {
  vec3 dir = normalize(vRel);
  c = mix(tone(c), hazeColor(dir), hazeAmount(vRel));
  return vec4(encode(c) + (grain() - .5) / 255., a);
}
`;

// Shadow of the rider, from its own small map.
export const RIDER_SHADE = `
uniform highp sampler2DShadow riderShadow;
uniform mat4 riderMatrix;
uniform highp sampler2DShadow crowdShadow;
uniform mat4 crowdMatrix;
uniform float crowdOn;
// Shadows of the other riders, softer and over a longer stretch of road.
float crowdShade(vec3 n) {
  if (crowdOn < .5) return 1.;
  vec3 r = (crowdMatrix * vec4(vRel + n * .03, 1.)).xyz;
  vec2 e = abs(r.xy * 2. - 1.);
  float inside = 1. - smoothstep(.9, .99, max(e.x, e.y)), s = 0.;
  if (inside <= 0.) return 1.;
  r.z = min(r.z - .0003, .999);
  s += textureLod(crowdShadow, r + vec3(.00035, .00015, 0.), 0.);
  s += textureLod(crowdShadow, r + vec3(-.00035, -.00015, 0.), 0.);
  s += textureLod(crowdShadow, r + vec3(-.00015, .00035, 0.), 0.);
  s += textureLod(crowdShadow, r + vec3(.00015, -.00035, 0.), 0.);
  return mix(1., s * .25, inside);
}
float ownShade(vec3 n) {
  vec3 r = (riderMatrix * vec4(vRel + n * .012, 1.)).xyz;
  vec2 e = abs(r.xy * 2. - 1.);
  if (max(e.x, e.y) > .99) return 1.;
  float s = 0.;
  for (int i = 0; i < 4; i++) {
    vec2 o = vec2(i == 0 || i == 3 ? .0022 : -.0022, i < 2 ? .0022 : -.0022);
    s += textureLod(riderShadow, vec3(r.xy + o, min(r.z - .0006, .999)), 0.);
  }
  return s * .25;
}
float riderShade(vec3 n) { return mix(1., ownShade(n) * crowdShade(n), shadowOn); }
`;

// Four tileable channels: fine grain, patches, blotches and cloud cover.
function noiseTexture(size = 256) {
  const data = new Uint8Array(size * size * 4);
  const hash = (x, y, s) => {
    let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(s, 1274126177);
    h = Math.imul(h ^ (h >>> 13), 1103515245);
    h = Math.imul(h ^ (h >>> 16), 668265263);
    return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
  };
  const value = (x, y, cells, s) => {
    const u = (x / size) * cells, v = (y / size) * cells;
    const i = Math.floor(u), j = Math.floor(v);
    const a = u - i, b = v - j;
    const p = a * a * (3 - 2 * a), q = b * b * (3 - 2 * b);
    const h = (m, n) => hash((i + m) % cells, (j + n) % cells, s);
    return (h(0, 0) * (1 - p) + h(1, 0) * p) * (1 - q) + (h(0, 1) * (1 - p) + h(1, 1) * p) * q;
  };
  const layers = [[64, 128], [16, 32, 64], [4, 8, 16, 32], [3, 6, 12, 24, 48]];
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++)
      layers.forEach((cells, c) => {
        let sum = 0, weight = 0, w = 1;
        for (const n of cells) {
          sum += value(x, y, n, c * 7 + n) * w;
          weight += w;
          w *= 0.55;
        }
        data[(y * size + x) * 4 + c] = 255 * sum / weight;
      });
  const tex = new T.DataTexture(data, size, size);
  tex.wrapS = tex.wrapT = T.RepeatWrapping;
  tex.minFilter = T.LinearMipmapLinearFilter;
  tex.magFilter = T.LinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

// Decodes off the main thread and keeps the colour of transparent texels.
export async function bitmap(url, options = {}) {
  const response = await fetch(url);
  if (!response.ok) throw Error("No se pudo cargar " + url);
  return createImageBitmap(await response.blob(), {
    premultiplyAlpha: "none", colorSpaceConversion: "none", ...options,
  });
}

// Raw pixels, for the parts of the scenery that are decided on the processor.
export function pixels(image) {
  const canvas = new OffscreenCanvas(image.width, image.height);
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(image, 0, 0);
  return ctx.getImageData(0, 0, image.width, image.height);
}

export function photo(image, { srgb = true, repeat = false, mips = true, anisotropy = 4 } = {}) {
  const tex = new T.Texture(image);
  tex.flipY = false;
  if (srgb) tex.colorSpace = T.SRGBColorSpace;
  if (repeat) tex.wrapS = tex.wrapT = T.RepeatWrapping;
  tex.generateMipmaps = mips;
  if (!mips) tex.minFilter = T.LinearFilter;
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  // Once in graphics memory, the decoded picture is no longer needed.
  tex.onUpdate = () => image.close?.();
  return tex;
}

const SHADOW = 2048;
const REACH = 52;

export function lighting(renderer, assets) {
  const vec = (n = 3) => ({ value: n === 3 ? new T.Vector3() : n === 4 ? new T.Vector4() : new T.Vector2() });
  const uniforms = {
    sunDir: vec(), sunColor: vec(), skyColor: vec(), bounceColor: vec(), sunMask: vec(),
    haze: vec(), glow: vec(), zenith: vec(), landBox: vec(4), fogShape: vec(2),
    exposure: { value: 1 }, clouds: { value: 0 }, time: { value: 0 }, shadowOn: { value: 1 }, adapt: { value: 1 },
    lightMap: { value: null }, coverMap: { value: null }, noiseMap: { value: noiseTexture() },
    sunShadow: { value: null }, shadowMatrix: { value: new T.Matrix4() },
  };

  // Without multisampling, coverage becomes a plain cut-out.
  const gl = renderer.getContext(), cut = `const float CUT = ${gl.getParameter(gl.SAMPLES) > 1 ? ".02" : ".5"};`;
  function material({ vertex, fragment, uniforms: own = {}, ...options }) {
    // Coverage comes from alpha, but the canvas itself has to stay opaque.
    const opaque = options.alphaToCoverage && {
      blending: T.CustomBlending, blendSrc: T.OneFactor, blendDst: T.ZeroFactor,
      blendSrcAlpha: T.ZeroFactor, blendDstAlpha: T.OneFactor,
    };
    return new T.ShaderMaterial({
      ...opaque,
      uniforms: { ...uniforms, ...own },
      vertexShader: VERTEX + vertex,
      fragmentShader: cut + FRAGMENT + fragment,
      ...options,
    });
  }

  const target = new T.WebGLRenderTarget(SHADOW, SHADOW, { generateMipmaps: false });
  const depth = new T.DepthTexture(SHADOW, SHADOW, T.UnsignedIntType);
  depth.compareFunction = T.LessEqualCompare;
  depth.minFilter = depth.magFilter = T.LinearFilter;
  target.depthTexture = depth;
  uniforms.sunShadow.value = depth;
  const casters = new T.Scene();
  casters.matrixWorldAutoUpdate = true;
  const eye = new T.OrthographicCamera(-REACH, REACH, REACH, -REACH, 1, 420);
  const bias = new T.Matrix4().set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
  const shift = new T.Matrix4(), centre = new T.Vector3(), step = new T.Vector3();

  // The scenery casts the same shadow until the rider has moved a few metres.
  const drawn = new T.Vector3(Infinity), drawnSun = new T.Vector3(), project = new T.Matrix4();
  function shadows(focus, camera, force) {
    const fresh = force || drawn.distanceToSquared(focus) > 9 || !drawnSun.equals(uniforms.sunDir.value);
    if (fresh) {
      drawn.copy(focus);
      drawnSun.copy(uniforms.sunDir.value);
      aim(focus);
    }
    uniforms.shadowMatrix.value.copy(project)
      .multiply(shift.makeTranslation(camera.position.x, camera.position.y, camera.position.z));
    if (!fresh) return;
    renderer.setRenderTarget(target);
    renderer.clear(); // Without sun the map stays empty, but it must exist.
    if (uniforms.shadowOn.value) renderer.render(casters, eye);
    renderer.setRenderTarget(null);
  }
  function aim(focus) {
    // Move in whole texels, otherwise the edges crawl while riding.
    const texel = (2 * REACH) / SHADOW;
    eye.position.set(0, 0, 0);
    eye.lookAt(step.copy(uniforms.sunDir.value).negate());
    eye.updateMatrixWorld();
    centre.copy(focus).applyMatrix4(eye.matrixWorldInverse);
    centre.x = Math.round(centre.x / texel) * texel;
    centre.y = Math.round(centre.y / texel) * texel;
    centre.applyMatrix4(eye.matrixWorld);
    eye.position.copy(centre).addScaledVector(uniforms.sunDir.value, 210);
    eye.updateMatrixWorld();
    project.copy(bias).multiply(eye.projectionMatrix).multiply(eye.matrixWorldInverse);
  }

  // A second, tiny map gives the rider crisp contact shadows on the asphalt.
  const close = new T.WebGLRenderTarget(768, 768, { generateMipmaps: false });
  close.depthTexture = new T.DepthTexture(768, 768, T.UnsignedIntType);
  close.depthTexture.compareFunction = T.LessEqualCompare;
  close.depthTexture.minFilter = close.depthTexture.magFilter = T.LinearFilter;
  const riderMatrix = { value: new T.Matrix4() };
  // The other riders share a larger one, drawn only when there are any around.
  const wide = new T.WebGLRenderTarget(2048, 2048, { generateMipmaps: false });
  wide.depthTexture = new T.DepthTexture(2048, 2048, T.UnsignedIntType);
  wide.depthTexture.compareFunction = T.LessEqualCompare;
  wide.depthTexture.minFilter = wide.depthTexture.magFilter = T.LinearFilter;
  const crowdMatrix = { value: new T.Matrix4() }, crowdOn = { value: 0 };
  const crowd = { scene: new T.Scene() }, field = new T.OrthographicCamera(-32, 32, 32, -32, 1, 160);
  const rider = {
    scene: new T.Scene(),
    uniforms: { riderShadow: { value: close.depthTexture }, riderMatrix, crowdShadow: { value: wide.depthTexture }, crowdMatrix, crowdOn },
  };
  const lens = new T.OrthographicCamera(-1.5, 1.5, 1.5, -1.5, 1, 40);
  function contact(focus, camera) {
    lens.position.copy(focus).addScaledVector(uniforms.sunDir.value, 20);
    lens.lookAt(focus);
    lens.updateMatrixWorld();
    riderMatrix.value.copy(bias).multiply(lens.projectionMatrix).multiply(lens.matrixWorldInverse)
      .multiply(shift.makeTranslation(camera.position.x, camera.position.y, camera.position.z));
    renderer.setRenderTarget(close);
    renderer.clear();
    renderer.render(rider.scene, lens);
    renderer.setRenderTarget(null);
  }

  let blank = true;
  function company(focus, camera) {
    crowdOn.value = uniforms.shadowOn.value && crowd.scene.children.some((o) => o.visible) ? 1 : 0;
    if (!crowdOn.value && !blank) return;
    blank = false; // The map must exist even before anybody comes.
    field.position.copy(focus).addScaledVector(uniforms.sunDir.value, 80);
    field.lookAt(focus);
    field.updateMatrixWorld();
    crowdMatrix.value.copy(bias).multiply(field.projectionMatrix).multiply(field.matrixWorldInverse)
      .multiply(shift.makeTranslation(camera.position.x, camera.position.y, camera.position.z));
    renderer.setRenderTarget(wide);
    renderer.clear();
    renderer.render(crowd.scene, field);
    renderer.setRenderTarget(null);
  }

  const dome = new T.Mesh(
    new T.SphereGeometry(1, 24, 12),
    new T.ShaderMaterial({
      side: T.BackSide, depthWrite: false,
      uniforms: { ...uniforms, skyMap: { value: null }, sunAzimuth: { value: 0 }, veil: { value: 7 } },
      vertexShader: VERTEX + `
        void main() {
          vNormal = position;
          vRel = position;
          gl_Position = projectionMatrix * vec4(mat3(viewMatrix) * position * 100., 1.);
          gl_Position.z = gl_Position.w * .999999;
        }`,
      fragmentShader: FRAGMENT + `
        uniform sampler2D skyMap;
        uniform float sunAzimuth, veil;
        void main() {
          vec3 d = normalize(vRel);
          float az = atan(d.x, -d.z) - sunAzimuth;
          float el = degrees(asin(d.y));
          vec2 uv = vec2(fract(.5 + az / 6.2831853), (46. - max(el, -1.5)) / 48.);
          vec3 c = textureLod(skyMap, uv, 0.).rgb;
          c = mix(c, zenith, smoothstep(36., 46., el));
          c = mix(hazeColor(d), c, smoothstep(-.6, veil, el));
          gl_FragColor = vec4(encode(c) + (grain() - .5) / 255., 1.);
        }`,
    }),
  );
  dome.frustumCulled = false;
  dome.renderOrder = 50;
  dome.name = "sky";

  const skies = {};
  let wanted, waiting = 0;
  function sky(name) {
    return (skies[name] ??= (async () => {
      const width = Math.min(6144, renderer.capabilities.maxTextureSize);
      let image = await bitmap(assets + "sky-" + name + ".jpg");
      if (image.width > width)
        image = await createImageBitmap(image, { resizeWidth: width, resizeQuality: "high" });
      const tex = photo(image, { mips: false, anisotropy: 1 });
      tex.wrapS = T.RepeatWrapping;
      renderer.initTexture(tex);
      return tex;
    })());
  }
  // Swap light and sky together once the new sky has arrived.
  async function mood(name) {
    if (!MOODS[name]) name = "morning";
    if (wanted === name) return false;
    wanted = name;
    waiting++;
    const tex = await sky(name).finally(() => waiting--);
    if (wanted !== name) return false;
    const m = MOODS[name];
    const a = T.MathUtils.degToRad(m.azimuth), e = T.MathUtils.degToRad(m.elevation);
    uniforms.sunDir.value.set(Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e));
    for (const [key, list] of [["sunColor", m.sun], ["skyColor", m.sky], ["bounceColor", m.ground],
      ["sunMask", m.mask], ["haze", m.haze], ["glow", m.glow], ["zenith", m.zenith]])
      uniforms[key].value.set(...list);
    uniforms.fogShape.value.set(m.density, m.falloff);
    uniforms.exposure.value = m.exposure;
    uniforms.clouds.value = m.clouds;
    uniforms.shadowOn.value = name === "mist" ? 0 : 1;
    dome.material.uniforms.skyMap.value = tex;
    dome.material.uniforms.sunAzimuth.value = a;
    dome.material.uniforms.veil.value = name === "mist" ? 38 : 7;
    return true;
  }
  return {
    // Whether a new sky is on its way.
    get changing() { return waiting > 0; },
    uniforms, material, casters, shadows, rider, crowd, contact, company, dome, mood,
    // Share of direct sun left by the mountains: [morning, evening] bytes of the light map.
    sunlit: (bytes) => { const m = uniforms.sunMask.value; return m.x + m.y ? (bytes[0] * m.x + bytes[1] * m.y) / 255 : 1; },
    dispose() { for (const t of [target, close, wide]) { t.depthTexture.dispose(); t.dispose(); } },
  };
}
