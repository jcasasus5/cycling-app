// Replays a recorded climb second by second. Pure functions, no 3D.
export const MAX_GHOSTS = 5;
// Distinct in hue and lightness from each other and from the rider's orange.
export const KITS = [
  { jersey: "#1f6fe5", accent: "#ffffff" },
  { jersey: "#f7cf1d", accent: "#17212b" },
  { jersey: "#c2185b", accent: "#ffffff" },
  { jersey: "#12a37a", accent: "#ffffff" },
  { jersey: "#a78bfa", accent: "#17212b" },
];

const clamp = (x, low, high) => Math.min(high, Math.max(low, x));
export const smooth = (x, from, to) => {
  const t = clamp((x - from) / (to - from), 0, 1);
  return t * t * (3 - 2 * t);
};

// The clock of a climb runs from the start to the summit. Every sample is one
// simulated second, moving or not, and longer silences (a manual pause, a lost
// connection) count in full, so resting never pays off.
// Keep in step with climb_bests in supabase/migrations and climb_clock in app/db.py.
export function rideStep(previousMs, ms) {
  const gap = ms - previousMs;
  return gap > 1500 ? gap / 1000 : 1;
}

export function rideClock(samples) {
  return samples.reduce((sum, sample, i) =>
    sum + (i ? rideStep(samples[i - 1].timestamp_ms, sample.timestamp_ms) : 1), 0);
}

// The last sample covers only part of a second before the line.
export function finishSeconds(clock, last, endKm) {
  const part = last.speed_kph > 0 ? ((endKm - last.km) * 3600) / last.speed_kph : 1;
  return clock - 1 + clamp(part, 0, 1);
}

// Monotone cubic through (time, metres): keeps the speed of every second
// without jumps between them, and never rides backwards.
function curve(times, meters) {
  const n = times.length - 1;
  const slope = [];
  for (let i = 0; i < n; i++) slope.push((meters[i + 1] - meters[i]) / (times[i + 1] - times[i]));
  const speed = times.map((_, i) => {
    const a = slope[i - 1] ?? slope[i] ?? 0, b = slope[i] ?? a;
    return a > 0 && b > 0 ? (2 * a * b) / (a + b) : 0;
  });
  function locate(time) {
    let low = 0, high = n - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (times[middle] <= time) low = middle;
      else high = middle - 1;
    }
    const h = times[low + 1] - times[low];
    return { i: low, h, t: clamp((time - times[low]) / h, 0, 1) };
  }
  function at(time) {
    if (!n) return meters[0];
    const { i, h, t } = locate(time), t2 = t * t, t3 = t2 * t;
    return meters[i] * (2 * t3 - 3 * t2 + 1) + speed[i] * h * (t3 - 2 * t2 + t)
      + meters[i + 1] * (3 * t2 - 2 * t3) + speed[i + 1] * h * (t3 - t2);
  }
  return { at, locate, slope, speed };
}

// `times`, `meters` and `cadence` describe the start of each recorded second.
export function ghostTrack({ seconds, times, meters, cadence }, end) {
  const knots = [], road = [], rpm = [];
  times.forEach((time, i) => {
    if (time >= seconds || (knots.length && time <= knots.at(-1))) return;
    // Riding only fills the second after a sample: the rest was standing still.
    if (knots.length && time - knots.at(-1) > 1.5) {
      knots.push(knots.at(-1) + 1);
      road.push(clamp(meters[i], road.at(-1), end));
      rpm.push(0);
    }
    knots.push(time);
    road.push(clamp(meters[i], road.at(-1) ?? 0, end));
    rpm.push(cadence[i] ?? 0);
  });
  if (!knots.length) throw Error("Este tiempo no tiene un recorrido válido.");
  knots.push(seconds);
  road.push(end);
  const line = curve(knots, road);
  // Without a cadence sensor, turn the legs at a plausible climbing cadence.
  const sensor = rpm.some((value) => value > 0);
  const legs = [0];
  line.slope.forEach((speed, i) => {
    const turns = sensor ? clamp(rpm[i], 0, 140) : speed > 0.3 ? 74 : 0;
    legs.push(legs[i] + (turns * Math.PI * (knots[i + 1] - knots[i])) / 30);
  });
  const cranks = curve(knots, legs);
  const exit = Math.max(2, line.speed.at(-1));
  return {
    seconds,
    // `rest` is how far past the summit this rider freewheels before stopping.
    position(time, rest = 0) {
      if (time < seconds) return line.at(time);
      return rest ? end + rest * (1 - Math.exp((-exit * (time - seconds)) / rest)) : end;
    },
    phase: (time) => cranks.at(time),
    // First moment at which this rider reached a point of the climb.
    timeAt(m) {
      if (m <= road[0]) return 0;
      let low = 0, high = road.length - 1;
      while (low < high) {
        const middle = (low + high) >> 1;
        if (road[middle] < m) low = middle + 1;
        else high = middle;
      }
      const done = (m - road[low - 1]) / (road[low] - road[low - 1]);
      return knots[low - 1] + clamp(done, 0, 1) * (knots[low] - knots[low - 1]);
    },
  };
}

// The simulation advances once a second, a little unevenly. Show it one second
// late so there is always a next point to ride towards at a steady pace, and
// put the ghosts on that same clock.
export class Playhead {
  constructor(clock, meters, now) {
    this.knots = [{ clock, meters }];
    this.clock = clock;
    this.arrived = this.seen = now;
  }
  push(clock, meters, now) {
    const last = this.knots.at(-1);
    if (clock <= last.clock) return;
    if (clock - last.clock > 1.5) this.knots.push({ clock: clock - 1, meters: last.meters });
    this.knots.push({ clock, meters: Math.max(meters, last.meters) });
    this.knots = this.knots.slice(-4);
    this.line = null;
    this.arrived = now;
  }
  at(now) {
    const last = this.knots.at(-1).clock;
    const dt = Math.max(0, now - this.seen) / 1000;
    const due = Math.min(last, last - 1.08 + (now - this.arrived) / 1000);
    const error = due - this.clock - dt;
    this.seen = now;
    // Follow the timer smoothly, but catch up at once after a pause.
    if (error > 1.5) this.clock = due;
    else this.clock += Math.max(0, dt + error * (1 - Math.exp(-dt * 2)));
    this.clock = Math.min(last, this.clock);
    this.line ??= curve(this.knots.map((k) => k.clock), this.knots.map((k) => k.meters));
    return { clock: this.clock, meters: this.line.at(this.clock) };
  }
}

// Time between passing the same point (+ the rider is ahead), in road order.
export function standings(ghosts, clock, meters) {
  return ghosts.map((ghost) => ({
    ghost,
    distance: ghost.track.position(clock) - meters,
    finished: clock >= ghost.track.seconds,
    seconds: ghost.track.timeAt(meters) - clock,
  })).sort((a, b) => b.distance - a.distance || a.ghost.track.seconds - b.ghost.track.seconds);
}

// The user rides at this fraction of the half width, right of the centre line.
export const RIDER_LINE = 0.48;
export const EDGE = 0.35; // Handlebar clearance to the verge.
// From right to left. The third ghost takes the gap on the user's right.
const ORDER = [2, 0, 1, 3, 4];

// Metres right of the centre line for every ghost. It depends only on where
// everybody is, so it is as continuous as their progress. Riders never swap
// sides: whoever comes within 14 m makes room, completely at 3 m, long before
// two bikes could touch. Alone, each keeps a line left of the user's, whose
// back would hide it otherwise.
export function lateral(positions, m, half) {
  const me = half * RIDER_LINE, edge = EDGE - half;
  const left = clamp((me - edge) / 4, 0.6, 1.05);
  const right = Math.min(1.05, half - EDGE - me);
  // Clearance owed between two riders. Far apart it stops being a constraint.
  const clearance = (a, b, space) => {
    const apart = smooth(Math.abs(a - b), 3, 14);
    return space * (1 - apart) - 2 * half * apart;
  };
  const order = ORDER.filter((i) => i < positions.length);
  // First, from the verge inwards: how far left each one may go while leaving
  // room for those beyond. Then, from the user outwards, who has to move over.
  const room = [];
  order.toReversed().forEach((i, k, all) => {
    room[i] = Math.max(edge, ...all.slice(0, k).map((j) => room[j] + clearance(positions[i], positions[j], left)));
  });
  const x = [];
  order.forEach((i, k) => {
    const own = half * (-0.2 + 0.06 * (2 - k)) + 0.1 * Math.sin(positions[i] / 23 + i * 2.1);
    x[i] = Math.max(own, room[i]);
    if (i === 2) x[i] = Math.max(x[i], me + clearance(positions[i], m, right));
    else x[i] = Math.min(x[i], me - clearance(positions[i], m, left));
    for (const j of order.slice(0, k)) x[i] = Math.min(x[i], x[j] - clearance(positions[i], positions[j], left));
  });
  return x;
}
