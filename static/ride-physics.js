// Nominal grades from Garmin Tacx Smart Trainer Features, Wahoo KICKR
// specifications and Elite Direto XR. Don't guess from a brand alone.
const profiles = [
  [/\bflux ?2\b|\bt2980\b/, 16, false],
  [/\bflux s\b|\bflux smart\b|\bt2900s?\b/, 10, false],
  [/\bflow smart\b|\bt2240\b/, 6, false],
  [/\bneo (?:2t?|3m|smart|bike)\b/, 25, true],
  [/\bkickr core\b/, 16, false],
  [/\bkickr v6\b/, 20, false],
  [/\bdireto xr/, 24, false]
];

export function trainerProfile(info, settings) {
  const name = [info?.model, info?.name].join(" ").toLowerCase().replace(/[-_]+/g, " ");
  const match = profiles.find(([pattern]) => pattern.test(name));
  const nominal = match?.[1];
  const manual = settings.trainer_max_grade;
  return {
    nominal,
    min: settings.enable_negative_grades ? -(settings.trainer_descent_limit || Infinity) : 0,
    max: Math.min(manual || Infinity, nominal ?? Infinity),
    motor: match?.[2]
  };
}

// SI units. Solve m(v1-v0)/dt = P/v1 - F with short implicit steps so
// starting from rest doesn't require dividing by zero or inventing a speed.
export function simulateSecond(speedKph, power, grade, settings, wheelKph = 0) {
  const mass = settings.rider_weight_kg + settings.bike_weight_kg;
  const gradeAt = typeof grade === "function" ? grade : () => grade;
  const watts = Math.max(0, power ?? 0) * 0.97;
  let v = speedKph / 3.6;
  let meters = 0;
  for (let i = 0; i < 10; i++) {
    const angle = Math.atan(gradeAt(meters) / 100);
    const roadForce = mass * 9.81 * (Math.sin(angle) + 0.004 * Math.cos(angle));
    const drag = 0.5 * 1.225 * 0.32 * v * v;
    const free = v - 0.1 * (roadForce + drag) / mass;
    const next = (free + Math.sqrt(free * free + 0.4 * watts / mass)) / 2;
    meters += (v + next) * 0.05;
    v = next;
  }
  // With no power sensor preserve wheel speed, allowing gravity to take over.
  if (power == null && (gradeAt(0) >= 0 || wheelKph > v * 3.6)) {
    return { speed: wheelKph, meters: wheelKph / 3.6 };
  }
  return { speed: v * 3.6, meters };
}

// The drivetrain sets flywheel speed at a given cadence. Approximate freehub
// engagement as that speed catches the virtual bike, retaining FTMS rolling
// and aerodynamic resistance at 0% instead of commanding an ERG target.
export function resistanceGrade(grade, settings, profile, metrics, speed) {
  const target = grade * settings.trainer_difficulty / 100;
  if (target >= 0) return Math.min(profile.max, target);
  if (!settings.enable_negative_grades) return 0;
  const downhill = Math.max(profile.min, target);
  if (profile.motor || !(metrics.cadence_rpm > 0 || metrics.power_w > 0)) return downhill;
  const ratio = (metrics.speed_kph || 0) / Math.max(1, speed);
  const engagement = Math.min(1, Math.max(0, (ratio - 0.75) / 0.25));
  return engagement === 1 ? 0 : Math.max(downhill, -0.5) * (1 - engagement);
}

export function smoothGrade(previous, target) {
  if (previous == null) return target;
  return previous + Math.max(-2, Math.min(2, target - previous));
}
