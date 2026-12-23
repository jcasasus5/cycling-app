import test from "node:test";
import assert from "node:assert/strict";
import { ghostTrack, rideClock, finishSeconds, standings, Playhead, lateral, RIDER_LINE } from "../static/lab/ghost-track.js";

// Position at the start of each second, as recorded by the app.
function record(speeds, cadence = 80) {
  let m = 0;
  const meters = speeds.map((v) => { const at = m; m += v; return at; });
  const times = speeds.map((_, i) => i);
  return { track: ghostTrack({ seconds: speeds.length, times, meters, cadence: speeds.map(() => cadence) }, m), end: m, meters };
}
const near = (a, b, error = 1e-6) => assert.ok(Math.abs(a - b) <= error, `${a} != ${b}`);

test("keeps the recorded position every second, not the average speed", () => {
  const { track, meters, end } = record([...Array(60).fill(3), ...Array(60).fill(9)]);
  meters.forEach((m, second) => near(track.position(second), m));
  assert.equal(track.position(60), 180);
  assert.equal(track.position(120), end);
  near(track.position(30.5), 91.5);
});

test("never goes backwards nor jumps speed between frames", () => {
  const { track } = record(Array.from({ length: 200 }, (_, i) => Math.max(0, 4 + 4 * Math.sin(i / 5))));
  let last = 0, lastSpeed = null;
  for (let t = 1 / 60; t < 200; t += 1 / 60) {
    const m = track.position(t), speed = (m - last) * 60;
    assert.ok(speed >= -1e-6);
    if (lastSpeed != null) assert.ok(Math.abs(speed - lastSpeed) < 0.2);
    last = m; lastSpeed = speed;
  }
});

test("stands still during a pause and rides on afterwards", () => {
  const track = ghostTrack({ seconds: 34, times: [0, 1, 2, 32, 33], meters: [0, 4, 8, 12, 16], cadence: [80, 80, 80, 80, 80] }, 20);
  near(track.position(2), 8);
  near(track.position(3), 12);
  near(track.position(20), 12);
  near(track.position(33), 16);
  assert.equal(track.phase(5), track.phase(30));
});

test("rolls past the summit and stops there", () => {
  const { track, end } = record(Array(100).fill(4));
  assert.equal(track.position(100, 9), end);
  assert.ok(track.position(101, 9) > end + 2);
  near(track.position(300, 9), end + 9, 0.01);
  assert.equal(track.phase(300), track.phase(100));
});

test("legs follow the cadence, with a fallback when there is no sensor", () => {
  near(record(Array(60).fill(4), 90).track.phase(60), 90 * 2 * Math.PI);
  assert.ok(record(Array(60).fill(4), 0).track.phase(60) > 0);
});

test("the gap is the time between passing the same point", () => {
  const ghost = { track: record(Array(100).fill(4)).track };
  const [ahead] = standings([ghost], 60, 200);
  near(ahead.distance, 40);
  near(ahead.seconds, -10);
  const [behind] = standings([ghost], 40, 200);
  near(behind.distance, -40);
  near(behind.seconds, 10);
});

test("stops, pauses and lost connections count, and the finish is timed within the last second", () => {
  const at = (s) => ({ timestamp_ms: s * 1000 });
  assert.equal(rideClock([at(0), at(1.02), at(2)]), 3);
  assert.equal(rideClock([at(0), at(1), at(301), at(302)]), 303);
  assert.equal(rideClock([at(0), at(1), at(5), at(6)]), 7);
  near(finishSeconds(100, { km: 9.996, speed_kph: 36 }, 10), 99.4);
  assert.equal(finishSeconds(100, { km: 9.9, speed_kph: 36 }, 10), 100);
});

test("the view moves steadily between uneven ticks and stays on the ghosts' clock", () => {
  const { track, meters } = record(Array(60).fill(5));
  const view = new Playhead(0, 0, 0);
  let tick = 1, last = null;
  for (let ms = 0; ms < 40000; ms += 16) {
    if (tick < 40 && ms >= tick * 1000 + 40 * Math.sin(tick)) { view.push(tick, meters[tick], ms); tick++; }
    const shown = view.at(ms);
    near(track.position(shown.clock), shown.meters, 1e-6);
    if (last != null && ms > 4000 && ms < 38000) near((shown.meters - last) / 0.016, 5, 0.6);
    last = shown.meters;
  }
});

test("after a pause the rider waits in place while the clock catches up", () => {
  const view = new Playhead(10, 50, 0);
  view.push(11, 54, 1000);
  view.at(2100);
  view.push(41, 58, 31000);
  const shown = view.at(31010);
  assert.ok(shown.clock > 39.8 && shown.clock < 41);
  assert.ok(shown.meters >= 54 && shown.meters < 55);
});

test("riders side by side never overlap and nobody leaves the road", () => {
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (const half of [1.87, 2, 2.7, 3.4]) {
    const me = half * RIDER_LINE;
    let closest = Infinity;
    for (let round = 0; round < 20000; round++) {
      const spread = [2, 6, 15][round % 3];
      const gaps = Array.from({ length: 1 + (round % 5) }, () => (random() - 0.5) * 2 * spread);
      const x = lateral(gaps, 0, half);
      gaps.forEach((s, i) => {
        assert.ok(Math.abs(x[i]) <= half - 0.34);
        if (Math.abs(s) < 1.9) closest = Math.min(closest, Math.abs(x[i] - me));
        gaps.forEach((other, j) => {
          if (j < i && Math.abs(other - s) < 1.9) closest = Math.min(closest, Math.abs(x[i] - x[j]));
        });
      });
    }
    assert.ok(closest >= 0.599, `${half}: ${closest}`);
  }
});

test("overtaking moves sideways smoothly", () => {
  for (const half of [2, 2.7, 3.4]) {
    let last;
    for (let gap = -30; gap < 30; gap += 0.05) {
      // The third rider drops back while the first comes forward: 0.1 m closer per step.
      const x = lateral([gap, gap / 2 + 3, 12 - gap, gap + 5, 1], 0, half);
      if (last) x.forEach((value, i) => assert.ok(Math.abs(value - last[i]) < 0.1));
      last = x;
    }
  }
});

test("rejects rides without samples", () => {
  assert.throws(() => ghostTrack({ seconds: 10, times: [], meters: [], cadence: [] }, 100));
});
