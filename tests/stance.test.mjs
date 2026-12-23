import test from "node:test";
import assert from "node:assert/strict";
import { Legs, Stance, climbingEffort, recordedStance, standsAt } from "../static/lab/stance.js";
import { ghostTrack } from "../static/lab/ghost-track.js";
import { simulateSecond } from "../static/ride-physics.js";

// Seconds, at 60 frames each, until the condition holds.
function until(stance, ride, done, limit = 60) {
  for (let i = 1; i <= limit * 60; i++) if (done(stance.update(1 / 60, ride))) return i / 60;
  return Infinity;
}

test("the rider stands above 120 % of the FTP and sits down when it eases", () => {
  const stance = new Stance(), flat = { cadence: 85, slope: 0.02 };
  assert.equal(until(stance, { ...flat, load: 1.1 }, (s) => s.standing), Infinity);
  const up = until(stance, { ...flat, load: 1.4 }, (s) => s.standing);
  assert.ok(up > 0.3 && up < 4, `stood after ${up} s`);
  assert.equal(until(stance, { ...flat, load: 1.12 }, (s) => !s.standing), Infinity, "small dips do not sit the rider");
  assert.ok(until(stance, { ...flat, load: 0.8 }, (s) => !s.standing) < 6);
});

test("steep ramps and heavy gears bring it forward", () => {
  assert.equal(standsAt(0, 85), 1.2);
  assert.ok(standsAt(0.12, 85) < 1.1 && standsAt(0.12, 85) > 1);
  assert.ok(standsAt(0.12, 50) < standsAt(0.12, 85));
});

test("power that jumps around the limit does not bounce the rider", () => {
  const stance = new Stance();
  let changes = 0, before = false;
  for (let i = 0; i < 120 * 60; i++) {
    stance.update(1 / 60, { load: 1.2 + 0.35 * Math.sin(i / 25) + 0.2 * Math.sin(i / 7), cadence: 80, slope: 0.03 });
    changes += stance.standing !== before;
    before = stance.standing;
  }
  assert.ok(changes <= 10, `${changes} changes in two minutes`);
});

test("without pedalling nobody stands, and the feet finish level", () => {
  const stance = new Stance(), legs = new Legs();
  until(stance, { load: 1.6, cadence: 80, slope: 0 }, (s) => s.standing);
  assert.ok(until(stance, { load: 0, cadence: 0, slope: 0 }, (s) => !s.standing) < 0.1);
  for (let i = 0; i < 137; i++) legs.update(1 / 60, 80);
  let before = legs.phase;
  for (let i = 0; i < 300; i++) {
    const phase = legs.update(1 / 60, 0);
    assert.ok(phase >= before && phase - before < 0.2, "never backwards nor in jumps");
    before = phase;
  }
  assert.ok(Math.abs(Math.cos(legs.phase)) < 0.01);
});

test("the effort of a recording agrees with the physics of the ride", () => {
  const settings = { rider_weight_kg: 75, bike_weight_kg: 9 };
  for (const [watts, grade] of [[200, 8], [300, 5], [250, 12]]) {
    let speed = 10;
    for (let i = 0; i < 300; i++) ({ speed } = simulateSecond(speed, watts, grade, settings));
    assert.ok(Math.abs(climbingEffort(speed / 3.6, grade / 100) * 75 - watts) < 0.03 * watts);
  }
});

test("a ghost attacks where it rode harder than usual", () => {
  // 600 s at 3 m/s on 7 %, with one minute at 4.6 m/s.
  const n = 600, times = [...Array(n).keys()], meters = [0];
  for (let t = 1; t < n; t++) meters.push(meters[t - 1] + (t > 300 && t <= 360 ? 4.6 : 3));
  const track = ghostTrack({ seconds: n, times, meters, cadence: times.map(() => 78) }, meters.at(-1) + 3);
  const at = recordedStance(track, () => 0.07);
  assert.equal(at(200).stand, false);
  assert.equal(at(330).stand, true);
  assert.equal(at(420).stand, false);
  assert.equal(at(n + 5).stand, false);
});
