// Keeps the ride fluid: lowers resolution and grass when frames take too long.
const LEVELS = [[1, 1], [0.84, 0.85], [0.7, 0.7], [0.58, 0.5], [0.48, 0.35]];
const SLOW = 21, SAMPLES = 50, RETRY = 25000;

export function governor(apply) {
  let level = 0, last = 0, times = [], before = 0, changed = 0, retried = false, locked = false;
  const set = (next, now) => {
    level = next;
    changed = now;
    times = [];
    apply(...LEVELS[level]);
  };
  return {
    get level() { return level; },
    // Call once per drawn frame.
    tick(now) {
      const dt = now - last;
      last = now;
      // Pauses and the hitch of a change say nothing about the speed of the machine.
      if (dt > 200 || locked || now - changed < 600) return;
      times.push(dt);
      if (times.length < SAMPLES) return;
      const median = times.sort((a, b) => a - b)[SAMPLES >> 1];
      times = [];
      if (before && median > before * 0.93) {
        // Lower quality did not help, so the limit is elsewhere: a 30 Hz screen, for example.
        locked = true;
        before = 0;
        set(Math.max(0, level - 1), now);
      } else if (median > SLOW && level < LEVELS.length - 1) {
        before = median;
        set(level + 1, now);
      } else {
        before = 0;
        if (level && !retried && median < SLOW * 0.9 && now - changed > RETRY) {
          retried = true;
          set(level - 1, now);
        }
      }
    },
  };
}
