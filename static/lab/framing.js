// Valdrôme, 15:00–16:30. Manual anchors at the tyre contact line (75%
// of frame height). Each pair is x on a 200-wide reference and heading
// in degrees towards the bend. The final right turn includes a passing car.
const anchors = [
  [115, 6],
  [112, 5],
  [109, 2],
  [107, 0],
  [106, -2],
  [104, -3],
  [103, -4],
  [102, -5],
  [100, -6],
  [99, -6],
  [98, -6],
  [97, -5],
  [98, -4],
  [99, -3],
  [100, -2],
  [102, -1],
  [104, 0],
  [106, 1],
  [106, 1],
  [105, 1],
  [104, 2],
  [104, 4],
  [106, 6],
  [110, 8],
  [114, 9],
  [115, 8],
  [112, 6],
  [108, 4],
  [106, 2],
  [104, 1],
  [103, 1],
  [103, 1],
  [104, 2],
  [106, 3],
  [107, 5],
  [108, 7],
  [112, 9],
  [118, 10],
  [120, 10],
  [117, 8],
  [112, 5],
  [106, 3],
  [103, 2],
  [101, 1],
  [100, 0],
  [100, 0],
];

// Cubic interpolation keeps the pan continuous, even on a seek or replay.
export function framing(seconds) {
  const x = Math.max(0, Math.min(anchors.length - 1, seconds / 2));
  const i = Math.floor(x),
    t = x - i;
  const [center, angle] = [0, 1].map((axis) => {
    const value = (n) =>
      anchors[Math.max(0, Math.min(anchors.length - 1, n))][axis];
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
  return { center: center / 200, heading: (angle * Math.PI) / 180 };
}
