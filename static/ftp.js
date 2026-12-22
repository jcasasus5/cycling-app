// Upper limit of each zone as a fraction of FTP. Each zone starts 1 W above
// the previous one, so no power value falls between two zones.
const zones = [
  ["Z1", "Recuperación", 0.55],
  ["Z2", "Resistencia", 0.75],
  ["Z3", "Tempo", 0.87],
  ["SS", "Sweet Spot", 0.94],
  ["Z4", "Umbral", 1.05],
  ["Z5", "VO2 máx.", 1.2],
  ["Z6", "Anaeróbico", Infinity]
];

export function powerZones(ftp) {
  let from = 0;
  return zones.map(([code, label, to]) => {
    const zone = {
      code, label, from, to,
      low: from ? Math.floor(ftp * from) + 1 : 0,
      high: Math.floor(ftp * to)
    };
    from = to;
    return zone;
  });
}

function average(values) {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
}

export function bestRollingAverage(samples, seconds) {
  let sum = 0;
  let best = 0;
  samples.forEach((sample, i) => {
    sum += sample.power_w;
    if (i >= seconds) sum -= samples[i - seconds].power_w;
    if (i >= seconds - 1) best = Math.max(best, sum / seconds);
  });
  return best;
}

// Seconds at 0 W count: dropping them would join separate efforts and raise the FTP.
export function estimateFtp(mode, samples) {
  const test = samples.filter(sample => sample.phase === "test");
  const source = mode === "ramp"
    ? bestRollingAverage(test, 60)
    : average(test.slice(0, 1200).map(sample => sample.power_w));
  return { source: Math.round(source), ftp: Math.round(source * (mode === "ramp" ? 0.75 : 0.95)), seconds: test.length };
}

export function rampExhausted(samples, target) {
  const recent = samples.slice(-8);
  if (recent.length < 8) return false;
  return recent.every(sample => sample.power_w < Math.max(1, target) * 0.85)
    || recent.every(sample => sample.cadence_rpm > 0 && sample.cadence_rpm < 50);
}

// Leaving a zone takes 2% of FTP beyond its limit, so the label does not
// flicker when riding near a boundary.
export function zoneFor(ftp, watts, current = null) {
  if (!ftp || watts == null) return null;
  const power = Math.max(0, Math.round(watts));
  const zones = powerZones(ftp);
  const held = zones.find(zone => zone.code === current?.code);
  const margin = ftp * 0.02;
  if (held && power >= held.low - margin && power <= held.high + margin) return held;
  return zones.find(zone => power <= zone.high);
}

// By clock time, not sample count: a resumed ride starts with old samples.
export function recentPower(samples) {
  const last = samples.at(-1);
  if (!last || last.paused) return null;
  const recent = samples.slice(-20).filter(sample => !sample.paused && sample.timestamp_ms > last.timestamp_ms - 10000);
  return recent.length < 3 ? null : average(recent.map(sample => sample.power_w));
}

// A ride only proves a minimum: it can raise the FTP, never lower it.
export function raisesFtp(effort, ftp) {
  return Boolean(effort) && effort.ftp_w > 0 && effort.ftp_w >= ftp * 1.02;
}
