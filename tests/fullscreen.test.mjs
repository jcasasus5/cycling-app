import assert from "node:assert/strict";
import test from "node:test";
import { fullView } from "../static/lab/fullscreen.js";

function page({ api = true } = {}) {
  const handlers = {}, classes = new Set();
  const fire = (type, event = {}) => handlers[type]?.forEach((f) => f({ target: {}, key: "", ...event }));
  const doc = {
    fullscreenElement: null,
    addEventListener: (type, f) => (handlers[type] ??= []).push(f),
    body: { classList: {
      add: (c) => classes.add(c), remove: (c) => classes.delete(c),
      toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)),
    } },
    documentElement: api ? { requestFullscreen: async () => { doc.fullscreenElement = doc.documentElement; } } : {},
    exitFullscreen: async () => { doc.fullscreenElement = null; fire("fullscreenchange"); },
  };
  globalThis.document = doc;
  return { doc, fire, classes };
}

test("F and Escape work even without the Fullscreen API", () => {
  const { fire, classes } = page({ api: false });
  let drawn = 0;
  const view = fullView(() => true, () => drawn++);
  fire("keydown", { key: "f" });
  assert.ok(view.on && classes.has("ride-full"));
  fire("keydown", { key: "Escape" });
  assert.ok(!view.on && !classes.has("ride-full"));
  assert.equal(drawn, 2);
});

test("leaving full screen from the browser restores the page once", async () => {
  const { doc, classes } = page();
  let drawn = 0;
  const view = fullView(() => true, () => drawn++);
  view.toggle();
  await doc.exitFullscreen();
  assert.ok(!view.on && !classes.has("ride-full"));
  assert.equal(drawn, 2);
});

test("the shortcut stays out of the way", () => {
  const { fire } = page();
  let climb = false;
  const view = fullView(() => climb, () => {});
  fire("keydown", { key: "f" });
  climb = true;
  fire("keydown", { key: "f", ctrlKey: true });
  fire("keydown", { key: "f", target: { closest: () => ({}) } });
  assert.equal(view.on, false);
});
