import test from "node:test";
import assert from "node:assert/strict";
import { powerZones, estimateFtp, rampExhausted, zoneFor, recentPower, raisesFtp } from "../static/ftp.js";

const effort = (seconds, power_w, phase = "test") => Array.from({ length: seconds }, () => ({ phase, power_w, cadence_rpm: 90 }));

test("every whole watt belongs to exactly one zone", () => {
  for (const ftp of [137, 200, 238, 250, 333]) {
    const zones = powerZones(ftp);
    for (let watts = 0; watts <= ftp * 2; watts++) {
      assert.equal(zones.filter(zone => watts >= zone.low && watts <= zone.high).length, 1, `${watts} W, FTP ${ftp}`);
    }
  }
});

test("a ramp uses 75% of the best continuous minute after the warm-up", () => {
  const samples = [...effort(300, 400, "warmup"), ...effort(60, 200), ...effort(60, 300)];
  assert.deepEqual(estimateFtp("ramp", samples), { source: 300, ftp: 225, seconds: 120 });
  assert.equal(estimateFtp("ramp", effort(59, 300)).ftp, 0);
});

test("a stop lowers the result instead of joining the efforts around it", () => {
  assert.equal(estimateFtp("ramp", [...effort(30, 300), ...effort(30, 0), ...effort(30, 300)]).source, 150);
  assert.equal(estimateFtp("twenty", effort(1200, 250)).ftp, 238);
  assert.equal(estimateFtp("twenty", [...effort(1080, 250), ...effort(120, 0)]).source, 225);
});

test("a ramp ends after eight seconds below target or grinding", () => {
  assert.equal(rampExhausted(effort(8, 200), 200), false);
  assert.equal(rampExhausted(effort(8, 160), 200), true);
  assert.equal(rampExhausted([...effort(7, 0), ...effort(1, 200)], 200), false);
  assert.equal(rampExhausted(effort(8, 200).map(s => ({ ...s, cadence_rpm: 45 })), 200), true);
});

test("a zone holds near its limits and changes once clearly past them", () => {
  // FTP 240: Z3 ends at 208, SS at 225. The margin is 4.8 W.
  assert.equal(zoneFor(240, 208.4).code, "Z3");
  assert.equal(zoneFor(240, 208.5).code, "SS");
  const tempo = zoneFor(240, 200);
  assert.equal(zoneFor(240, 212, tempo).code, "Z3");
  assert.equal(zoneFor(240, 213, tempo).code, "SS");
  assert.equal(zoneFor(240, 0).code, "Z1");
  assert.equal(zoneFor(240, 900).code, "Z6");
  assert.equal(zoneFor(0, 200), null);
  assert.equal(zoneFor(240, null), null);
});

test("recent power ignores pauses and samples from an earlier session", () => {
  const at = (seconds, power_w, paused = false) => ({ timestamp_ms: seconds * 1000, power_w, paused });
  const old = Array.from({ length: 20 }, (_, i) => at(i, 400));
  assert.equal(recentPower([...old, at(90000, 100), at(90001, 100)]), null);
  assert.equal(recentPower([...old, at(90000, 100), at(90001, 100), at(90002, 130)]), 110);
  assert.equal(recentPower([at(1, 0, true), at(2, 200), at(3, 200), at(4, 200)]), 200);
  assert.equal(recentPower([at(1, 200), at(2, 200), at(3, 200), at(4, 0, true)]), null);
  assert.equal(recentPower([]), null);
});

test("a ride can only raise the FTP, by at least 2%", () => {
  assert.equal(raisesFtp({ ftp_w: 244 }, 240), false);
  assert.equal(raisesFtp({ ftp_w: 245 }, 240), true);
  assert.equal(raisesFtp({ ftp_w: 180 }, 240), false);
  assert.equal(raisesFtp({ ftp_w: 180 }, 0), true);
  assert.equal(raisesFtp({ ftp_w: 0 }, 0), false);
  assert.equal(raisesFtp(null, 0), false);
});
