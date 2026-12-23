// How a rider reacts to the effort: when to leave the saddle and how the legs
// turn. Pure functions, no 3D.
const clamp = (x, low, high) => Math.min(high, Math.max(low, x));
const smooth = (x, from, to) => {
  const t = clamp((x - from) / (to - from), 0, 1);
  return t * t * (3 - 2 * t);
};

// W/kg of an amateur's FTP, for riders who have not set theirs.
export const TYPICAL_FTP = 2.8;

// Share of the FTP that lifts a rider off the saddle. Steep ramps and heavy
// gears bring it forward, as on the road: 120 % on the flat, about 100 % at 12 %.
export function standsAt(slope = 0, cadence = 80) {
  return 1.2 - 0.13 * smooth(slope, 0.05, 0.12) - (cadence > 0 ? 0.1 * (1 - smooth(cadence, 50, 68)) : 0);
}

const SETTLE = 1.2; // Seconds that smooth the pedal strokes out of the power reading.
export class Stance {
  constructor() {
    this.load = 0;
    this.standing = false;
    this.since = Infinity;
  }
  // load: power as a share of the FTP.
  update(dt, { load, cadence, slope }) {
    this.load += (load - this.load) * (1 - Math.exp(-dt / SETTLE));
    this.since += dt;
    const limit = standsAt(slope, cadence);
    // Nobody pops up and down: each position lasts, unless the legs stop.
    if (!this.standing && cadence > 0 && this.since > 3 && this.load > limit) this.change(true);
    else if (this.standing && (cadence <= 0 || (this.since > 4 && this.load < limit - 0.17))) this.change(false);
    return this;
  }
  change(standing) {
    this.standing = standing;
    this.since = 0;
  }
}

// Turns the cranks without jerks. When the rider stops pedalling, the feet
// finish level instead of freezing anywhere.
export class Legs {
  constructor() {
    this.phase = Math.PI / 2;
    this.rate = 0;
  }
  update(dt, cadence) {
    const goal = (clamp(cadence, 0, 200) * Math.PI) / 30;
    this.rate += (goal - this.rate) * (1 - Math.exp(-dt / (goal ? 0.35 : 0.25)));
    if (goal) return (this.phase += this.rate * dt);
    const left = (((Math.PI / 2 - this.phase) % Math.PI) + Math.PI) % Math.PI;
    this.phase += Math.min(left, Math.max(this.rate, 3 * left) * dt);
    return this.phase;
  }
}

// W/kg to climb at a steady speed (m/s), bicycle included, as in ride-physics.js.
export function climbingEffort(speed, slope) {
  const grade = Math.atan(slope), mass = 84 / 75;
  return Math.max(0, speed * (mass * 9.81 * (Math.sin(grade) + 0.004 * Math.cos(grade)) + 0.196 * speed * speed / 75)) / 0.97;
}

// Position of a recorded rider at any time. Ghosts carry no power, so their
// effort comes from speed and gradient, compared with their own average.
export function recordedStance(track, slope) {
  const n = Math.ceil(track.seconds), efforts = [];
  for (let t = 0; t <= n; t++) {
    const a = Math.max(0, t - 3), b = Math.min(track.seconds, t + 3);
    const speed = (track.position(b) - track.position(a)) / Math.max(1, b - a);
    efforts.push(climbingEffort(speed, slope(track.position(t))));
  }
  const riding = efforts.filter((x) => x > 0.3);
  const usual = riding.reduce((sum, x) => sum + x, 0) / Math.max(1, riding.length) || 1;
  const stance = new Stance(), up = new Uint8Array(n + 1), load = new Float32Array(n + 1);
  for (let t = 0; t <= n; t++) {
    const turned = t < n ? track.phase(t + 1) - track.phase(t) : 0;
    // A long climb is ridden a little below the FTP.
    stance.update(1, { load: (efforts[t] / usual) * 0.92, cadence: (turned * 30) / Math.PI, slope: slope(track.position(t)) });
    up[t] = stance.standing;
    load[t] = stance.load;
  }
  return (time) => {
    const i = clamp(Math.floor(time), 0, n);
    return { stand: time < track.seconds && up[i] === 1, effort: load[i] };
  };
}
