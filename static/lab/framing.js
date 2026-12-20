// Samples at the midpoint of each 500 ms interval. Interpolate in media
// time, so pauses, playback-rate changes and seeks use the displayed road.
export function framing(samples, seconds) {
  const x = Math.max(0, Math.min(samples.length - 1, seconds * 2 - 0.5));
  const i = Math.floor(x),
    t = x - i;
  const [center, heading] = [0, 1].map((axis) => {
    const value = (n) =>
      samples[Math.max(0, Math.min(samples.length - 1, n))][axis];
    const a = value(i - 1),
      b = value(i),
      c = value(i + 1),
      d = value(i + 2);
    return (
      b +
      0.5 *
        t *
        (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)))
    );
  });
  return { center, heading };
}

// The recording stays still. Account for object-fit: cover on narrow screens.
export function contactOffset(center, width, height) {
  const sourceWidth = Math.max(width, (height * 16) / 9);
  return (center - 0.5) * sourceWidth;
}
