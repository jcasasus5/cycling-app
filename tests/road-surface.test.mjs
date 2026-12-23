import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { route } from "../static/lab/engine/land.js";
import { ribbon, surface } from "../static/lab/engine/ground.js";

test("wheels rest on the asphalt that is drawn, on every climb", () => {
  const read = (file) => JSON.parse(readFileSync(new URL(`../static/lab/${file}.json`, import.meta.url)));
  for (const { id } of read("catalog")) {
    const path = route(read(id), read(id + "-scene").rows);
    const land = { reach: () => 1, section: () => 0 };
    let worst = 0;
    for (let start = 0; start + 100 < path.end; start += 700) {
      const { position, road, origin } = ribbon(land, path, start), across = position.length / 3 / 81;
      // Corners of the mesh, and the middle of the sides between them.
      for (let s = 0; s < 80; s++)
        for (let c = 10; c < 14; c++)
          for (const other of [0, 1, across]) {
            const a = s * across + c, b = a + other;
            const m = start + (road[4 * a] + road[4 * b]) / 2, x = (road[4 * a + 1] + road[4 * b + 1]) / 2;
            const y = origin[1] + (position[3 * a + 1] + position[3 * b + 1]) / 2;
            worst = Math.max(worst, Math.abs(surface(path, m, x) - y));
          }
    }
    assert.ok(worst < 0.004, `${id}: ${worst.toFixed(4)} m`);
  }
});
