import test from "node:test";
import assert from "node:assert/strict";
import { simulateSecond, resistanceGrade, smoothGrade, trainerProfile } from "../static/ride-physics.js";

const settings = {
  rider_weight_kg: 75, bike_weight_kg: 9, trainer_difficulty: 100,
  trainer_max_grade: 0, trainer_descent_limit: 0, enable_negative_grades: true
};

function ride(grade, watts, options = settings, seconds = 60) {
  let speed = 0;
  for (let i = 0; i < seconds; i++) speed = simulateSecond(speed, watts, grade, options).speed;
  return speed;
}

test("gravity and inertia work at zero wheel speed, with or without power data", () => {
  assert.equal(ride(0, 0), 0);
  assert.equal(ride(10, 0), 0);
  assert.ok(ride(-4, 0) > 0);
  assert.ok(ride(-8, 0) > ride(-4, 0));
  assert.ok(ride(-8, 200) > ride(-8, 0));
  assert.ok(ride(-8, null) > 0);
  assert.ok(simulateSecond(25, 0, 0, settings).speed > 20);
  assert.equal(simulateSecond(0, null, 8, settings, 13).speed, 13);
});

test("climb speed responds to watts and total mass, independently of resistance caps", () => {
  const speed = ride(22.8, 250);
  assert.ok(speed > 4 && speed < 5);
  assert.ok(ride(22.8, 300) > speed);
  assert.ok(ride(22.8, 250, {...settings, bike_weight_kg: 15}) < speed);
  assert.ok(ride(16, 250) > speed);
  for (const [name, max] of [["Tacx FLUX S",10],["Tacx FLUX 2 Smart",16],
    ["KICKR CORE",16],["KICKR v6",20],["Elite Direto XR-T",24],["Tacx NEO 2T",25]]) {
    const profile = trainerProfile({name}, settings);
    assert.equal(resistanceGrade(28, settings, profile, {}, 0), max);
    assert.equal(ride(22.8, 250, {...settings, trainer_max_grade: max, trainer_difficulty: 50}), speed);
  }
});

test("manual limits, difficulty and gradual transitions", () => {
  const options = {...settings, trainer_difficulty: 50, trainer_max_grade: 9};
  const profile = trainerProfile({name:"Unknown"}, options);
  assert.equal(resistanceGrade(12, options, profile, {}, 0), 6);
  assert.equal(resistanceGrade(24, options, profile, {}, 0), 9);
  assert.equal(smoothGrade(4, 14), 6);
  assert.equal(smoothGrade(6, -8), 4);
});

test("descents allow freewheeling, engagement and disabling negative FTMS commands", () => {
  const profile = trainerProfile({name:"KICKR CORE"}, settings);
  const pedal = speed_kph => resistanceGrade(-8, settings, profile, {speed_kph,cadence_rpm:90}, 40);
  assert.ok(pedal(20) < pedal(39));
  assert.equal(pedal(45), 0);
  assert.equal(resistanceGrade(-15, settings, profile, {}, 40), -15);
  const flat = {...settings,enable_negative_grades:false};
  assert.equal(resistanceGrade(-8, flat, profile, {}, 40), 0);
  assert.equal(ride(-8, 0, flat), ride(-8, 0));
});

test("fast descents use every crossed profile section", () => {
  const variable = simulateSecond(65, 0, m => m < 5 ? -10 : 10, settings);
  assert.ok(variable.speed < simulateSecond(65, 0, -10, settings).speed);
  assert.ok(variable.speed > simulateSecond(65, 0, 10, settings).speed);
});

test("automatic descents respect manual and detected limits without changing gravity", () => {
  const manual = {...settings, trainer_descent_limit: 5};
  const info = {name:"Tacx NEO 2T"};
  const profile = trainerProfile(info, settings);
  assert.equal(resistanceGrade(-20, settings, profile, {}, 30), -20);
  assert.equal(resistanceGrade(-20, manual, trainerProfile(info, manual), {}, 30), -5);
  profile.min = -12;
  assert.equal(resistanceGrade(-20, settings, profile, {}, 30), -12);
  assert.equal(ride(-20, 0), ride(-20, 0, manual));
});
