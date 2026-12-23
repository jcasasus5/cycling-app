// Roadside structures: everything built by people shares one mesh format and one material.
import * as T from "../three/three.module.min.js";
import { LAMPS } from "./ground.js?v=2";
import { hash } from "./flora.js";
import { clamp, mix } from "./land.js?v=2";

export const PAINT = 0, STEEL = 1, MASONRY = 2, CONCRETE = 3, REFLECT = 4, ROCK = 5, SIGN = 6, FACADE = 7, ROOF = 8, CHALK = 9;

const linear = (hex) => {
  const f = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  return [f(hex >> 16), f((hex >> 8) & 255), f(hex & 255)];
};

// Accumulates flat faces around an origin.
export function builder(origin) {
  const position = [], normal = [], tint = [], info = [], index = [];
  const [ox, oy, oz] = origin;
  const colors = new Map();
  const color = (hex) => colors.get(hex) || (colors.set(hex, linear(hex)), colors.get(hex));
  // Corners in anticlockwise order seen from outside. uv: per corner, or none.
  function face(points, hex, kind, uv, dark = 0) {
    const [a, b, c] = points, k = position.length / 3;
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz);
    if (l < 1e-7) return;
    nx /= l; ny /= l; nz /= l;
    const rgb = color(hex);
    points.forEach((p, i) => {
      position.push(p[0] - ox, p[1] - oy, p[2] - oz);
      normal.push(nx, ny, nz);
      tint.push(...rgb, kind);
      info.push(...(uv ? uv[i] : [0, 0]), Array.isArray(dark) ? dark[i] : dark);
      if (i > 1) index.push(k, k + i - 1, k + i);
    });
  }
  // Box from a centre and three half axes.
  function box(c, x, y, z, hex, kind, dark = 0) {
    const v = (i, j, k) => [0, 1, 2].map((d) => c[d] + i * x[d] + j * y[d] + k * z[d]);
    const w = Math.hypot(...x) * 2, h = Math.hypot(...y) * 2, l = Math.hypot(...z) * 2;
    const q = (a, b, cc, d, s, t) => face([a, b, cc, d], hex, kind, [[0, 0], [s, 0], [s, t], [0, t]], dark);
    q(v(-1, -1, 1), v(1, -1, 1), v(1, 1, 1), v(-1, 1, 1), w, h);
    q(v(1, -1, -1), v(-1, -1, -1), v(-1, 1, -1), v(1, 1, -1), w, h);
    q(v(1, -1, 1), v(1, -1, -1), v(1, 1, -1), v(1, 1, 1), l, h);
    q(v(-1, -1, -1), v(-1, -1, 1), v(-1, 1, 1), v(-1, 1, -1), l, h);
    q(v(-1, 1, 1), v(1, 1, 1), v(1, 1, -1), v(-1, 1, -1), w, l);
    q(v(-1, -1, -1), v(1, -1, -1), v(1, -1, 1), v(-1, -1, 1), w, l);
  }
  function geometry() {
    if (!index.length) return null;
    const g = new T.BufferGeometry();
    g.setAttribute("position", new T.Float32BufferAttribute(position, 3));
    g.setAttribute("normal", new T.Float32BufferAttribute(normal, 3));
    g.setAttribute("tint", new T.Float32BufferAttribute(tint, 4));
    g.setAttribute("info", new T.Float32BufferAttribute(info, 3));
    g.setIndex(position.length / 3 > 65535 ? new T.Uint32BufferAttribute(index, 1) : new T.Uint16BufferAttribute(index, 1));
    return g;
  }
  return { face, box, geometry, origin };
}

export function structureMaterial(light, layers, signs) {
  return light.material({
    uniforms: { groundMap: { value: layers }, signMap: { value: signs } },
    side: T.DoubleSide,
    vertex: `
      attribute vec4 tint;
      attribute vec3 info;
      varying vec4 vTint;
      varying vec3 vInfo;
      void main() { vTint = tint; vInfo = info; vNormal = normal; place(position); }`,
    fragment: LAMPS + `
      uniform highp sampler2DArray groundMap;
      uniform sampler2D signMap;
      varying vec4 vTint;
      varying vec3 vInfo;
      vec3 stone(vec3 p, vec3 n, float scale) {
        vec3 w = pow(abs(n), vec3(4.)); w /= w.x + w.y + w.z; p /= scale;
        return texture(groundMap, vec3(p.zy, 3.)).rgb * w.x + texture(groundMap, vec3(p.xz, 3.)).rgb * w.y + texture(groundMap, vec3(p.xy, 3.)).rgb * w.z;
      }
      float cell(vec2 i) { return fract(sin(dot(i, vec2(12.9898, 78.233))) * 43758.5453); }
      float soft = .01;
      float band(float x, float a, float b) { float f = soft; return clamp((x - a) / f + .5, 0., 1.) * clamp((b - x) / f + .5, 0., 1.); }
      void main() {
        vec3 n = normalize(vNormal), p = worldPoint(), v = normalize(vRel);
        if (!gl_FrontFacing) n = -n;
        float kind = floor(vTint.a + .5), gloss = 0., power = 30., mirror = 0., glow_ = 0.;
        vec3 c = vTint.rgb;
        vec4 patchy = texture2D(noiseMap, vec2(p.x + p.z, p.y * 1.3 + p.x * .2) / 5.);
        float near = 1. - smoothstep(25., 90., length(vRel));
        if (kind == 1.) {
          c *= .7 + .5 * patchy.g; gloss = .3; power = 38.; mirror = .16;
        } else if (kind == 2.) {
          vec2 q = vInfo.xy / vec2(.52, .27); q.x += .5 * mod(floor(q.y), 2.) + cell(vec2(floor(q.y), 3.)) * .4;
          vec2 i = floor(q), f = fract(q);
          vec2 e = min(f, 1. - f) * vec2(.52, .27) - .012 * (cell(i + 7.) + .4);
          float joint = smoothstep(-.004, .022, min(e.x, e.y));
          c *= stone(p, n, 1.6) * 2. * mix(.72, 1.22, cell(i)) * mix(mix(1., .42, near), 1., joint);
          c = mix(c, c * vec3(.62, .78, .42), smoothstep(.55, .75, patchy.b) * .5);
        } else if (kind == 3.) {
          c *= (.75 + .5 * patchy.b) * mix(vec3(1.), stone(p, n, 2.4) * 2., .45);
        } else if (kind == 4.) {
          glow_ = .35; gloss = .4;
        } else if (kind == 5.) {
          c *= stone(p, n, 1.5) * 2. * (.7 + .6 * patchy.g);
          c = mix(c, vec3(.09, .12, .035), smoothstep(.55, .95, n.y) * smoothstep(.45, .7, patchy.b) * .8);
        } else if (kind == 6.) {
          if (gl_FrontFacing) { vec4 t = texture2D(signMap, vInfo.xy); if (t.a < .5) discard; c = t.rgb; }
          else { if (texture2D(signMap, vInfo.xy).a < .5) discard; c = vec3(.3); }
          gloss = .03;
        } else if (kind == 9.) {
          vec4 t = texture2D(signMap, vInfo.xy);
          vec4 worn = texture2D(noiseMap, p.xz / 2.3);
          if (t.a * smoothstep(.12, .4, worn.r * .6 + worn.g * .4) < .5) discard;
          c = vec3(.6) * (.8 + .4 * patchy.g);
        } else if (kind == 7.) {
          float seed = vInfo.z;
          c *= .86 + .26 * patchy.b;
          c *= mix(.72, 1., smoothstep(0., .22, vInfo.y));
          vec2 i = floor(vInfo.xy), f = fract(vInfo.xy);
          float pick = cell(i + seed * 91.);
          float ground_ = 1. - step(.5, i.y);
          float door = ground_ * step(.78, pick);
          float w = .2 + .05 * cell(vec2(seed, 2.)), low = mix(.3, .02, door), high = .8;
          soft = max(max(fwidth(vInfo.x), fwidth(vInfo.y)), 1e-4);
          float open = band(f.x, .5 - w, .5 + w) * band(f.y, low, high);
          float frame = band(f.x, .5 - w - .035, .5 + w + .035) * band(f.y, low - .04, high + .05);
          float shutter = (band(f.x, .5 - w * 1.95, .5 - w) + band(f.x, .5 + w, .5 + w * 1.95)) * band(f.y, low, high) * step(.45, cell(vec2(seed, 5.))) * (1. - door);
          float has = step(.12, pick) * step(.02, vInfo.y);
          vec3 wood = mix(vec3(.12, .05, .025), mix(vec3(.02, .09, .06), vec3(.16, .02, .02), step(.7, cell(vec2(seed, 8.)))), step(.4, cell(vec2(seed, 6.))));
          c = mix(c, vec3(.42, .39, .34), frame * has);
          c = mix(c, wood * (.8 + .3 * step(.5, fract(f.y * 16.))), shutter * has);
          c = mix(c, mix(vec3(.018, .022, .028), wood * .8, door), open * has);
          float bars = max(band(f.x, .488, .512), band(f.y, .56, .585)) * open * has * (1. - door);
          c = mix(c, vec3(.5), bars * near);
          mirror = open * has * (1. - door) * (1. - bars) * .55;
        } else if (kind == 8.) {
          float row = fract(vInfo.y * 3.2), wave = .5 + .5 * sin(vInfo.x * 28.);
          float tiles = mix(1., (.62 + .38 * row) * (.75 + .35 * wave), near);
          c *= tiles * (.72 + .56 * patchy.g) * mix(.85, 1.15, cell(floor(vInfo.xy * vec2(4.4, 3.2))));
          c = mix(c, vec3(.16, .15, .08), smoothstep(.6, .8, patchy.b) * .45);
        }
        float dark = kind == 7. || kind == 9. ? 0. : vInfo.z;
        vec2 l = lightAt(p.xz) * vec2(1. - smoothstep(.0, .12, dark), 1. - .93 * dark);
        float shade = castShadow(n, 0.), sun = max(0., dot(n, sunDir)) * l.x * shade;
        // Walls get darker towards the ground.
        vec3 lit = c * (sunColor * sun + ambient(n) * l.y + lamps(vInfo.x, 0.) * smoothstep(.45, .8, dark) + glow_);
        vec3 h = normalize(sunDir - v);
        lit += sunColor * gloss * pow(max(0., dot(n, h)), power) * l.x * shade;
        vec3 e = reflect(v, n);
        lit += mirror * mix(bounceColor * .6, mix(haze, zenith, clamp(e.y, 0., 1.)) * 1.5, smoothstep(-.1, .15, e.y)) * l.y * (.35 + .65 * pow(1. - abs(dot(n, v)), 2.));
        gl_FragColor = finish(lit, 1.);
      }`,
  });
}

// Signs are drawn once into an atlas with cells of 256 px.
export function signAtlas(path, climb, signs, grades) {
  const COLS = 8, list = [];
  let at = 0;
  const slot = (wide, draw) => {
    if (wide && at % COLS === COLS - 1) at++;
    const cell = { col: at % COLS, row: Math.floor(at / COLS), wide };
    at += wide ? 2 : 1;
    list.push([cell, draw]);
    return cell;
  };
  const font = (weight, size) => weight + " " + size + "px system-ui, -apple-system, Segoe UI, sans-serif";
  const text = (ctx, value, x, y, weight, size, width) => {
    ctx.font = font(weight, size);
    ctx.fillText(value, x, y, width);
  };
  const plate = (ctx, x, y, w, h, r, fill) => {
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.fill();
  };
  const kilometres = new Map();
  for (let d = 0; d < path.end - 100; d += 1000) {
    const next = Math.min(path.end, d + 1000);
    const grade = 100 * (path.at(next)[1] - path.at(d)[1]) / (next - d);
    const height = Math.round(path.at(d)[1]);
    kilometres.set(d, slot(false, (ctx) => {
      const tone = grade >= 10 ? "#b3261e" : grade >= 7.5 ? "#d1581a" : grade >= 5 ? "#d99a16" : "#2f7d4f";
      plate(ctx, 4, 2, 248, 252, 20, "#f7f5ec");
      plate(ctx, 12, 10, 232, 62, 13, climb.fr ? "#1d4b8f" : "#144942");
      ctx.fillStyle = "#fff";
      text(ctx, climb.name.toUpperCase(), 128, 53, 700, 34, 214);
      ctx.fillStyle = "#1b2a2c";
      text(ctx, ((path.end - d) / 1000).toFixed(1).replace(".", ",") + " km", 128, 127, 800, 52, 220);
      text(ctx, height + " m", 128, 166, 600, 31, 220);
      plate(ctx, 12, 180, 232, 64, 13, tone);
      ctx.fillStyle = "#fff";
      text(ctx, grade.toFixed(1).replace(".", ",") + " %", 128, 229, 800, 48, 220);
    }));
  }
  const boards = signs.filter(([, label]) => label !== "grid").map(([d, label]) => {
    const town = /[a-z]/i.test(label);
    return { d, label, town, cell: slot(town, (ctx) => {
      if (town) {
        plate(ctx, 3, 40, 506, 176, 16, climb.fr ? "#b3261e" : "#1b2a2c");
        plate(ctx, 17, 54, 478, 148, 9, "#fbfaf4");
        ctx.fillStyle = "#17191a";
        text(ctx, label, 256, 156, 700, 82, 440);
        return;
      }
      ctx.fillStyle = "#fbfaf4";
      ctx.strokeStyle = "#b92020";
      ctx.lineJoin = "round";
      ctx.lineWidth = 26;
      ctx.beginPath();
      if (label === "!") {
        ctx.moveTo(128, 30); ctx.lineTo(238, 224); ctx.lineTo(18, 224); ctx.closePath();
      } else ctx.arc(128, 128, 110, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "#17191a";
      if (label === "!") {
        // Falling rocks.
        ctx.beginPath();
        ctx.moveTo(70, 206); ctx.lineTo(112, 104); ctx.lineTo(136, 206); ctx.fill();
        for (const [x, y, r] of [[150, 128, 10], [166, 160, 12], [158, 194, 14]]) { ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fill(); }
      } else text(ctx, label, 128, 170, 700, 118, 190);
    }) };
  });
  const top = Math.round(path.at(path.end)[1]).toLocaleString("es-ES", { useGrouping: false });
  const summit = slot(true, (ctx) => {
    plate(ctx, 2, 12, 508, 232, 20, "#f7f5ec");
    plate(ctx, 13, 23, 486, 210, 13, climb.fr ? "#5b3a22" : "#5a2e1c");
    ctx.fillStyle = "#fff";
    text(ctx, climb.fr ? "COL" : "PUERTO", 256, 72, 600, 34, 450);
    text(ctx, climb.name, 256, 140, 800, 70, 450);
    text(ctx, top + " m", 256, 212, 700, 56, 450);
  });
  const finish = slot(true, (ctx) => {
    ctx.fillStyle = "#c9391d";
    ctx.fillRect(0, 0, 512, 256);
    ctx.fillStyle = "#fff";
    text(ctx, "META", 256, 186, 900, 170, 460);
  });
  // Encouragement painted on the hardest ramps.
  const words = (climb.fr ? ["ALLEZ", "COURAGE", "HOP HOP"] : ["VENGA", "AÚPA", "ÁNIMO"]).map((word) => slot(true, (ctx) => {
    ctx.fillStyle = "#f4f2ea";
    text(ctx, word, 256, 210, 900, word.length > 5 ? 118 : 190, 490);
  }));
  const rows = Math.ceil(at / COLS), canvas = document.createElement("canvas");
  canvas.width = COLS * 256;
  canvas.height = rows * 256;
  const ctx = canvas.getContext("2d");
  ctx.textAlign = "center";
  for (const [cell, draw] of list) {
    ctx.save();
    ctx.translate(cell.col * 256, cell.row * 256);
    ctx.beginPath();
    ctx.rect(0, 0, cell.wide ? 512 : 256, 256);
    ctx.clip();
    draw(ctx);
    ctx.restore();
    cell.uv = [cell.col / COLS, cell.row / rows, (cell.col + (cell.wide ? 2 : 1)) / COLS, (cell.row + 1) / rows];
  }
  const map = new T.CanvasTexture(canvas);
  map.flipY = false;
  map.colorSpace = T.SRGBColorSpace;
  map.anisotropy = 8;
  return { map, kilometres, boards, summit, finish, words };
}

// Everything next to the asphalt along one chunk.
export function roadside(land, path, data, climb, atlas, start, length) {
  const middle = path.at(start + length / 2);
  const b = builder(middle), p = [0, 0, 0], r = [0, 0], fr = !!climb.fr;
  const limestone = data.biome.rock === "limestone";
  const point = (m, x, y) => {
    path.at(m, p);
    path.right(m, r);
    return [p[0] + r[0] * x, p[1] + y, p[2] + r[1] * x];
  };
  const first = Math.max(0, Math.round(start / 5)), last = Math.min(path.n - 1, Math.round((start + length) / 5));
  // Extrudes a profile of [x, y] points along the road, between rows a and b.
  function sweep(m0, m1, profile, hex, kind, { step = 2.5, caps = false, closed = false } = {}) {
    let before, dark0, length0 = 0;
    for (let m = m0; m < m1 + 0.01; m += step) {
      const shape = profile(m), line = shape.map(([x, y]) => point(m, x, y)), dark = path.dark(m);
      if (closed) line.push(line[0]);
      const run = [0];
      for (let i = 1; i < line.length; i++) run.push(run[i - 1] + Math.hypot(...[0, 1, 2].map((k) => line[i][k] - line[i - 1][k])));
      if (before)
        for (let i = 1; i < line.length; i++)
          b.face([before[i - 1], line[i - 1], line[i], before[i]], hex, kind,
            [[length0, run[i - 1]], [m, run[i - 1]], [m, run[i]], [length0, run[i]]], [dark0, dark, dark, dark0]);
      if (caps && (m === m0 || m + step > m1 + 0.01)) b.face(line, hex, kind, line.map((_, i) => [m, run[i]]), dark);
      before = line;
      dark0 = dark;
      length0 = m;
    }
  }
  const upright = (m, x, y, half, height, depth, hex, kind) => {
    const c = point(m, x, y + height / 2);
    path.right(m, r);
    b.box(c, [r[0] * half, 0, r[1] * half], [0, height / 2, 0], [-r[1] * depth, 0, r[0] * depth], hex, kind, path.dark(m));
  };
  const plate = (m, x, y, w, h, cell, back = 0) => {
    // Panels face the riders coming up, slightly turned towards the road.
    path.at(m, p);
    path.right(m, r);
    const turn = 0.1 * Math.sign(x), rx = r[0] * Math.cos(turn) - r[1] * Math.sin(turn), rz = r[1] * Math.cos(turn) + r[0] * Math.sin(turn);
    const c = [p[0] + r[0] * x + r[1] * back * -1, p[1] + y, p[2] + r[1] * x + r[0] * back];
    const [u0, v0, u1, v1] = cell.uv, q = (i, j) => [c[0] + rx * i * w / 2, c[1] + j * h / 2, c[2] + rz * i * w / 2];
    b.face([q(-1, -1), q(1, -1), q(1, 1), q(-1, 1)], 0xffffff, SIGN, [[u0, v1], [u1, v1], [u1, v0], [u0, v0]]);
  };
  const base = (m, side, edge) => {
    let c = 0;
    const L = [0, 0.6, 1.5, 2.8, 4.5];
    while (c < 3 && L[c + 1] < edge) c++;
    return mix(land.section(m, side, c), land.section(m, side, c + 1), (edge - L[c]) / (L[c + 1] - L[c]));
  };

  // Stretches of consecutive rows for which test() gives the same truthy value.
  function stretches(test, minimum, visit) {
    for (let i = first; i < last; ) {
      const value = test(path.rows[i], i);
      if (!value) { i++; continue; }
      let from = i, to = i;
      while (from > 0 && first - from < 8 && test(path.rows[from - 1], from - 1) === value) from--;
      while (to + 1 < path.n - 1 && to - last < 8 && test(path.rows[to + 1], to + 1) === value) to++;
      const stop = Math.min(to + 1, last);
      if (to - from + 1 >= minimum) visit(i * 5, stop * 5, value, from === i, to + 1 <= last);
      i = Math.max(stop, i + 1);
    }
  }

  for (const side of [-1, 1]) {
    const rise = side < 0 ? 2 : 7, barrier = rise + 1;
    const railed = (row) => row[1] === 0 && !row[12] && (row[barrier] === 1 || (!row[barrier] && row[rise] < -32));
    stretches((row) => railed(row), 3, (m0, m1, _, opens, closes) => {
      // W-shaped galvanised beam on posts.
      const line = (m) => {
        const sink = opens && m - m0 < 5 ? (1 - (m - m0) / 5) * 0.5 : closes && m1 - m < 5 ? (1 - (m1 - m) / 5) * 0.5 : 0;
        const x = side * (path.half(m) + 0.42), y = Math.max(-0.12, base(m, side, 0.42)) + 0.44 - sink;
        return [[0.03, 0], [-0.035, 0.035], [-0.035, 0.09], [0.022, 0.135], [0.022, 0.175], [-0.035, 0.22], [-0.035, 0.275], [0.03, 0.31]]
          .map(([a, h]) => [x + side * a, y + h]);
      };
      sweep(m0, m1, line, 0x878d8d, STEEL);
      for (let m = m0; m < m1; m += fr ? 4 : 4) {
        const x = side * (path.half(m) + 0.53), y = base(m, side, 0.55);
        upright(m, x, y - 0.3, 0.03, 1.02, 0.055, 0x727877, STEEL);
        if (Math.round(m) % 12 === 0) upright(m, side * (path.half(m) + 0.365), y + 0.76, 0.012, 0.1, 0.045, side > 0 ? 0xffa62b : 0xf4f2e2, REFLECT);
      }
    });
    stretches((row) => row[1] === 0 && row[barrier] === 2, 1, (m0, m1) => {
      const height = (m) => clamp(path.row(m)[rise] * 0.037, 0.62, 3);
      sweep(m0, m1, (m) => {
        const x = path.half(m) + 0.5, h = height(m);
        return [[side * x, -0.7], [side * (x + 0.05 * h), h], [side * (x + 0.05 * h + 0.42), h], [side * (x + 0.5), -0.7]];
      }, limestone ? 0xb9b1a0 : 0xa39a8c, MASONRY, { caps: true });
      sweep(m0, m1, (m) => {
        const x = path.half(m) + 0.45, h = height(m);
        return [[side * x, h], [side * x, h + 0.09], [side * (x + 0.62), h + 0.09], [side * (x + 0.62), h]];
      }, 0xaaa496, CONCRETE, { caps: true });
    });
    // Kerb and pavement in towns.
    stretches((row) => row[12] && !row[barrier] && row[1] === 0, 2, (m0, m1) => {
      sweep(m0, m1, (m) => {
        const x = path.half(m) + 0.02, slope = clamp(base(m, side, 1.7), -0.35, 0.5);
        return [[side * x, -0.1], [side * x, 0.13], [side * (x + 0.14), 0.14], [side * (x + 1.55), 0.15 + Math.max(0, slope) * 0.3], [side * (x + 1.6), -0.9 + Math.min(0, slope)]];
      }, 0x85827b, CONCRETE);
    });
    // Reflective posts.
    for (let i = first; i < last; i++) {
      const row = path.rows[i], m = i * 5;
      if (row[1] || row[12] || row[barrier] || railed(row) || i % 10 !== (side < 0 ? 0 : 5)) continue;
      const x = side * (path.half(m) + 0.55), y = base(m, side, 0.55);
      upright(m, x, y - 0.15, 0.05, 1.02, 0.022, 0xe9e7dd, PAINT);
      upright(m, x, y + 0.66, 0.052, 0.14, 0.024, fr ? 0xb3261e : 0x17191a, PAINT);
      upright(m, x, y + 0.69, 0.022, 0.075, 0.027, side > 0 ? 0xffb43b : 0xf6f4e6, REFLECT);
    }
    // Stones that came down the bank.
    for (let i = first; i < last; i++) {
      const row = path.rows[i], pick = hash(i, side, 21);
      if (row[1] || row[12] || row[barrier] || row[rise] < 28 || pick > 0.2 + row[rise] / 300) continue;
      const m = (i + pick) * 5, edge = 1 + 2.3 * hash(i, side, 22), size = 0.09 + 0.36 * hash(i, side, 23) ** 3;
      if (edge > land.reach(m, side)) continue;
      const c = point(m, side * (path.half(m) + edge), base(m, side, edge) + size * 0.25);
      const ring = (h, k, s) => [0, 1, 2, 3, 4].map((q) => {
        const a = q * 1.2566 + k + pick * 9, d = size * s * (0.75 + 0.5 * hash(i * 7 + q, k * 9, side + 30));
        return [c[0] + d * Math.cos(a), c[1] + h * size * (0.8 + 0.4 * hash(i + q, k, 31)), c[2] + d * Math.sin(a) * 0.8];
      });
      const low = ring(-0.5, 0, 0.95), mid = ring(0.12, 0.5, 1.08), high = ring(0.55, 0.9, 0.6), hex = limestone ? 0x9c9689 : 0x8a8276;
      for (const [u, v] of [[low, mid], [mid, high]])
        u.forEach((_, q) => {
          const t = (q + 1) % 5;
          b.face([u[t], u[q], v[q]], hex, ROCK);
          b.face([u[t], v[q], v[t]], hex, ROCK);
        });
      b.face(high.slice().reverse(), hex, ROCK);
    }
  }

  // Tunnels: vault with walls and a stone portal at each mouth.
  const VAULT = 5.15;
  stretches((row) => row[1] === -1, 1, (m0, m1, _, opens, closes) => {
    const arch = (m, grow = 0) => {
      const w = path.half(m) + 0.75 + grow, list = [[-w, -0.3], [-w, 2.6]];
      for (let i = 1; i < 12; i++) {
        const a = Math.PI * (1 - i / 12);
        list.push([w * Math.cos(a), 2.6 + (VAULT - 2.6 + grow) * Math.sin(a)]);
      }
      return [...list, [w, 2.6], [w, -0.3]];
    };
    sweep(m0, m1, arch, 0x8f8a80, CONCRETE);
    for (const [m, open] of [[m0, opens], [m1, closes]]) {
      if (!open) continue;
      const out = arch(m).map(([x, y]) => point(m, x, y)), top = VAULT + 1.7, w = path.half(m) + 3.6;
      const far = arch(m).map(([x, y], i, all) => point(m, i < 2 ? -w : i > all.length - 3 ? w : clamp(x * 1.6, -w, w), i === 0 || i === all.length - 1 ? -0.6 : i < 2 || i > all.length - 3 ? 2.6 : top));
      for (let i = 1; i < out.length; i++)
        b.face([out[i - 1], out[i], far[i], far[i - 1]], 0xb3ab9b, MASONRY,
          [[i - 1, 0], [i, 0], [i, 1.6], [i - 1, 1.6]].map(([a, h]) => [a * 0.9, h]));
    }
    for (let m = m0 + 10 - ((m0 - start) % 20); m < m1; m += 20) upright(m, 0, VAULT - 0.22, 0.55, 0.09, 0.09, 0xffc46b, REFLECT);
  });
  // Galleries: slab over the road, wall uphill and pillars facing the valley.
  stretches((row) => row[1] === -2, 1, (m0, m1) => {
    const up = path.row((m0 + m1) / 2)[2] > path.row((m0 + m1) / 2)[7] ? -1 : 1, H = 5.0;
    const w = (m) => path.half(m) + 0.7;
    sweep(m0, m1, (m) => [[-w(m) - 0.45, H], [w(m) + 0.45, H], [w(m) + 0.45, H + 0.55], [-w(m) - 0.45, H + 0.55]], 0xa09b90, CONCRETE, { closed: true, caps: true });
    sweep(m0, m1, (m) => [[up * w(m), -0.3], [up * w(m), H + 0.1]], 0x99938a, CONCRETE);
    for (let m = m0; m < m1; m += 5) {
      upright(m, -up * (w(m) + 0.1), -0.4, 0.24, H + 0.4, 0.3, 0xa7a297, CONCRETE);
      upright(m, 0, H - 0.34, w(m), 0.34, 0.16, 0x958f85, CONCRETE);
    }
    sweep(m0, m1, (m) => [[-up * (w(m) - 0.12), -0.3], [-up * (w(m) - 0.12), 0.78], [-up * (w(m) + 0.12), 0.78], [-up * (w(m) + 0.12), -0.3]], 0xaaa599, CONCRETE);
  });
  // Bridges: deck, edge beams and stone parapets.
  stretches((row) => row[1] > 0, 1, (m0, m1) => {
    const w = (m) => path.half(m) + 0.35;
    sweep(m0 - 2.5, m1 + 2.5, (m) => [[w(m) + 0.4, 0.02], [w(m) + 0.4, -1.1], [-w(m) - 0.4, -1.1], [-w(m) - 0.4, 0.02]], 0x9b958a, CONCRETE);
    for (const s of [-1, 1])
      sweep(m0 - 5, m1 + 5, (m) => [[s * w(m), -0.1], [s * w(m), 0.88], [s * (w(m) + 0.36), 0.88], [s * (w(m) + 0.36), -0.6]], limestone ? 0xb9b1a0 : 0xa39a8c, MASONRY, { caps: true });
  });

  const inside = (d) => d >= start && d < start + length;
  const post = (m, x, top, r = 0.032) => upright(m + 0.06, x, base(m, Math.sign(x), Math.min(4, Math.abs(x) - path.half(m))) - 0.3, r, top + 0.3, r, 0x8b9290, STEEL);
  for (const [d, cell] of atlas.kilometres)
    if (inside(d) && path.row(d)[1] >= 0) {
      const x = path.half(d) + 1.05, y = base(d, 1, 1.05);
      post(d, x, 1.62);
      plate(d, x, y + 1.36, 0.74, 0.74, cell);
    }
  for (const { d, town, cell } of atlas.boards)
    if (inside(d)) {
      const x = path.half(d) + (town ? 1.5 : 0.95), y = base(d, 1, town ? 1.5 : 0.95);
      for (const s of town ? [-0.55, 0.55] : [0]) post(d + (town ? 0.1 : 0), x + s, 2.3);
      plate(d, x, y + 2.15, town ? 1.7 : 0.82, 0.85, cell);
    }
  for (const [d, label] of data.signs)
    if (label === "grid" && inside(d))
      for (let i = 0; i < 12; i++) upright(d + i * 0.14, 0, 0.012, path.half(d), 0.035, 0.035, 0x4a4f50, STEEL);
  const end = path.end, steep = (path.at(start + length)[1] - path.at(start)[1]) / length;
  const chalk = (m0, cell, wide, long) => {
    const [u0, v0, u1, v1] = cell.uv, N = 4;
    const at = (u, v) => {
      const m = m0 + v * long, x = (u - 0.5) * wide, h = path.half(m);
      return point(m, x, 0.022 * h * (1 - (x / h) ** 2) + 0.012);
    };
    for (let i = 0; i < N; i++)
      for (const [a, c] of [[0, 0.5], [0.5, 1]]) {
        const y0 = i / N, y1 = (i + 1) / N, tu = (q) => mix(u0, u1, q), tv = (q) => mix(v1, v0, q);
        b.face([at(a, y0), at(c, y0), at(c, y1), at(a, y1)], 0xffffff, CHALK, [[tu(a), tv(y0)], [tu(c), tv(y0)], [tu(c), tv(y1)], [tu(a), tv(y1)]]);
      }
  };
  if (start >= 0 && start + length < end && steep > 0.082 && !path.row(start + 40)[1] && hash(start, 3, 51) < 0.32 + (end - start < 2000 ? 0.3 : 0))
    chalk(start + 30 + 30 * hash(start, 4, 52), atlas.words[Math.floor(hash(start, 5, 53) * 3)], Math.min(3.4, path.half(start) * 1.25), 5.5);
  if (inside(end)) {
    const x = path.half(end) + 1.9, y = base(end - 12, 1, 1.9);
    for (const s of [-0.8, 0.8]) post(end - 11.86, x + s, 2.7, 0.045);
    plate(end - 12, x, y + 2.05, 2.5, 1.25, atlas.summit);
    // Finish arch over the road.
    const w = path.half(end) + 0.9;
    sweep(end - 0.5, end, (m) => [[-path.half(m), 0.014], [0, 0.022 * path.half(m) + 0.014], [path.half(m), 0.014]], 0xd9d7cf, PAINT, { step: 0.5 });
    for (const s of [-1, 1]) upright(end, s * w, -0.4, 0.32, 5.1, 0.32, 0xc9391d, PAINT);
    upright(end, 0, 4.05, w + 0.32, 1.05, 0.32, 0xc9391d, PAINT);
    plate(end - 0.5, 0, 4.58, 2.0, 1.0, atlas.finish);
  }
  return b;
}
