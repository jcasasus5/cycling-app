// The other riders of a climb, for any 3D engine. The engine supplies:
//   half(m)          half width of the road
//   place(o, m, x)   stands a group x metres right of the centre line and
//                    returns { p, slope, bend }
//   join(ghost)      a rider as { group, animate(clock, m, slope, bend, dt), fade(opacity), dispose() }
import * as T from "./three/three.module.min.js";
import { smooth, lateral, EDGE } from "./ghost-track.js?v=2";

function nameTag(name, color, colorSpace) {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  const font = "700 44px system-ui";
  ctx.font = font;
  canvas.width = Math.min(620, Math.ceil(ctx.measureText(name).width)) + 78;
  canvas.height = 72;
  ctx.font = font;
  ctx.fillStyle = "#0b2320d0";
  ctx.beginPath();
  ctx.roundRect(0, 0, canvas.width, canvas.height, 24);
  ctx.fill();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(34, 36, 13, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "white";
  ctx.textBaseline = "middle";
  ctx.fillText(name, 58, 38, 620);
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = colorSpace;
  const tag = new T.Sprite(new T.SpriteMaterial({ map, transparent: true, depthWrite: false, fog: false }));
  tag.center.set(0.5, 0);
  tag.userData.aspect = canvas.width / canvas.height;
  return tag;
}

export function peloton(world, { half, place, join, tagColorSpace = T.SRGBColorSpace }) {
  const riders = new Map();
  const seen = new T.Vector3();
  let drawn = 0;
  function leave({ body, tag }) {
    world.remove(body.group, tag);
    body.dispose();
    tag.material.map.dispose();
    tag.material.dispose();
  }

  // Returns whether somebody is still to be dressed.
  return (camera, m, others, dt) => {
    const ghosts = others?.ghosts ?? [];
    for (const [id, item] of riders) {
      if (ghosts.some((ghost) => ghost.id === id)) continue;
      leave(item);
      riders.delete(id);
    }
    if (!ghosts.length) return false;
    camera.updateMatrixWorld();
    // At the summit they roll on and wait, spread along the road.
    const positions = ghosts.map((ghost, i) => ghost.track.position(others.clock, 5 + 3 * i));
    const x = lateral(positions, m, half(m));
    const tags = [];
    let joined = false, missing = false;
    ghosts.forEach((ghost, i) => {
      if (!riders.has(ghost.id)) {
        // One per frame, so that a whole group arriving does not stop the ride.
        if (joined) return void (missing = true);
        joined = true;
        const item = { body: join(ghost), tag: nameTag(ghost.name, ghost.kit.jersey, tagColorSpace) };
        world.add(item.body.group, item.tag);
        riders.set(ghost.id, item);
      }
      const item = riders.get(ghost.id);
      const { body, tag } = item, { group } = body;
      const s = positions[i];
      const { p, slope, bend } = place(group, s, T.MathUtils.clamp(x[i], EDGE - half(s), half(s) - EDGE));
      const depth = -seen.copy(p).applyMatrix4(camera.matrixWorldInverse).z;
      // Once dropped, a rider would fill the picture for as long as it follows
      // closely. Let it go right behind the user's wheel. The second limit is
      // for hairpins, where the camera cuts across the road.
      const solid = smooth(s - m, -2.3, -0.8) * smooth(depth, 1.1, 2.3);
      group.visible = solid > 0 && depth < 1500;
      tag.visible = group.visible && depth < 170;
      body.fade(group.visible ? solid : 0);
      if (!group.visible) return;
      if (depth < 400) body.animate(others.clock, s, slope, bend, dt);
      if (!tag.visible) return;
      const size = Math.min(1.7, Math.max(0.16, depth * 0.034));
      const width = size * tag.userData.aspect;
      tag.position.copy(p);
      tag.position.y += 1.95 + 0.1 * size;
      tag.scale.set(width, size, 1);
      tag.material.opacity = solid * (1 - smooth(depth, 90, 165));
      seen.copy(tag.position).applyMatrix4(camera.matrixWorldInverse);
      tags.push({ item, depth, size, x: seen.x / depth, y: seen.y / depth, w: width / depth, h: size / depth });
    });
    // Names of riders in line would cover each other. Stack them, nearest at the bottom.
    const now = performance.now(), ease = 1 - Math.exp((drawn - now) / 45);
    drawn = now;
    tags.sort((a, b) => a.depth - b.depth).forEach((tag, i) => {
      let y = tag.y;
      for (const other of tags.slice(0, i).sort((a, b) => a.top - b.top))
        if (Math.abs(tag.x - other.x) < (tag.w + other.w) / 2 && y < other.top && y + tag.h > other.top - other.h) y = other.top;
      tag.top = y + tag.h * 1.08;
      const lift = (y - tag.y) * tag.depth;
      const { item } = tag;
      item.lift = item.lift == null ? lift : item.lift + (lift - item.lift) * ease;
      item.tag.position.y += item.lift;
    });
    return missing;
  };
}
