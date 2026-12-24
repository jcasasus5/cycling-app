"""Open the impossible corners of a mapped route and leave the real bends alone.

Maps draw a street corner as a single point and some hairpins as a V. Ridden in 3D the
road folds there. Everything works on points about one metre apart.
"""

import numpy as np
from scipy.ndimage import gaussian_filter1d
from scipy.spatial import cKDTree

# Smoothing that lab_terrain.climb applies afterwards to every route, in metres.
BASE = 3.6
# Corners tighter than the first radius are opened up to the second one, without
# leaving the mapped road by more than the third value. All in metres.
CORNER = 9, 13, 6
# A turn beyond these degrees is a hairpin, which really is closed: only fix the folds.
TURN = 140
HAIRPIN = 5.5, 7, 4
# Leave the road as mapped unless its radius grows at least this much.
GAIN = 1.25


def smoothstep(t):
    t = np.clip(t, 0, 1)
    return t * t * (3 - 2 * t)


def blur(p, sigma):
    """Gaussian along the road that keeps both ends in place."""
    k = np.arange(1, 81)[:, None]
    before = p[0] + (p[0] - p[1]) * k[::-1]
    after = p[-1] + (p[-1] - p[-2]) * k
    return gaussian_filter1d(np.vstack([before, p, after]), sigma, axis=0)[80:-80]


def bearings(steps):
    return np.unwrap(np.arctan2(steps[:, 0], steps[:, 1]))


def radius(p):
    """Radius at every point, over the 5 m between two points of the altimetry."""
    h = bearings(np.gradient(p, axis=0))
    s = np.r_[0, np.linalg.norm(np.diff(p, axis=0), axis=1).cumsum()]
    i = np.arange(len(p))
    a, b = np.maximum(i - 2, 0), np.minimum(i + 3, len(p) - 1)
    return (s[b] - s[a]) / np.maximum(abs(h[b] - h[a]), 1e-6)


def cut(p, a, b, sigma):
    """Take the corner on the inside, as a street junction is ridden."""
    m = np.arange(len(p))
    away = np.maximum(np.maximum(a - m, m - b), 0)
    weight = 1 - smoothstep((away - sigma) / (2 * sigma))
    return p + weight[:, None] * (blur(p, sigma) - p)


def widen(p, a, b, sigma):
    """Spread the turn of a hairpin over more road. The apex keeps its place."""
    i, j = max(0, a - 40), min(len(p) - 1, b + 40)
    steps = np.diff(p[i : j + 1], axis=0)
    h = gaussian_filter1d(bearings(steps), sigma, mode="nearest")
    length = np.linalg.norm(steps, axis=1)[:, None]
    q = p[i] + np.vstack([[0, 0], (length * np.column_stack([np.sin(h), np.cos(h)])).cumsum(0)])
    # Return to the mapped road little by little.
    q += (p[j] - q[-1]) * smoothstep(np.linspace(0, 1, len(q)))[:, None]
    return np.vstack([p[:i], q, p[j + 1 :]])


def round_corners(line, same_length=False):
    """Return the route with its corners opened and what was done to each one.

    Opening a corner shortens the road. With same_length the start moves back by the
    metres saved, because records and ghosts depend on the position of later points.

    Every report has metres from the start, radius before and after, and how far the
    new road leaves the mapped one.
    """
    line = np.asarray(line, float)
    size = 111132 * np.array([np.cos(np.deg2rad(line[:, 1].mean())) * 1.0017, 1])
    p = line * size
    dist = np.r_[0, np.linalg.norm(np.diff(p, axis=0), axis=1).cumsum()]
    if dist[-1] < 100:
        return line.tolist(), []
    m = np.linspace(0, dist[-1], int(dist[-1]) + 1)
    vertices, p = p, np.column_stack([np.interp(m, dist, v) for v in p.T])
    straight = p
    mapped = blur(p, BASE)
    tree = cKDTree(mapped)
    tight = np.flatnonzero(radius(mapped) < CORNER[0])
    report = []
    for group in np.split(tight, np.flatnonzero(np.diff(tight) > 25) + 1):
        if not len(group):
            continue
        a, b = group[0], group[-1]
        near = slice(max(0, a - 45), b + 46)
        before = after = radius(blur(p, BASE)[near]).min()
        turn = np.ptp(bearings(np.gradient(mapped[max(0, a - 12) : b + 13], axis=0)))
        hairpin = np.degrees(turn) > TURN
        fold, goal, limit = HAIRPIN if hairpin else CORNER
        drift, options = 0, []
        for sigma in range(3, 17) if before < fold else ():
            q = (widen if hairpin else cut)(p, a, b, sigma)
            final = blur(q, BASE)[near]
            away = tree.query(final)[0].max()
            if away > limit:
                break
            options.append((radius(final).min(), away, q))
            if options[-1][0] >= goal:
                break
        best = max((o[0] for o in options), default=0)
        if best > before * GAIN:
            # The mildest change that gets almost all the improvement.
            after, drift, p = next(o for o in options if o[0] >= 0.95 * best)
        report.append([int(m[(a + b) // 2]), float(before), float(after), float(drift)])
    moved = np.abs(p - straight).max(axis=1) > 1e-6
    if not moved.any():
        return line.tolist(), report
    # Everything outside the opened corners keeps the vertices of the map.
    kept = ~moved[np.minimum(np.searchsorted(m, dist), len(m) - 1)]
    order = np.argsort(np.r_[dist[kept], m[moved]], kind="stable")
    road = np.vstack([vertices[kept], p[moved]])[order]
    if same_length:
        saved = dist[-1] - np.linalg.norm(np.diff(road, axis=0), axis=1).sum()
        back = road[0] - road[1]
        road = np.vstack([road[0] + back * saved / np.linalg.norm(back), road])
    return (road / size).tolist(), report
