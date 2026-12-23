# /// script
# requires-python = ">=3.12"
# dependencies = ["numpy", "trimesh", "embreex", "scipy"]
# ///
"""Body of the 3D cyclist, static/lab/assets/cyclist.bin.

    uv run scripts/ciclista.py [cache folder]

Takes the CC0 human of MakeHuman, gives it an athletic build, smooths what lies
under the clothes, sits it on the bicycle and stores it with the frame of every
bone in that position. static/lab/body.js reads the result and rider.js moves it.

Axes of the result: metres, x to the right, y up, facing -z, the origin on the
road halfway between the wheels.
"""
import gzip
import json
import re
import sys
import tempfile
import urllib.request
from pathlib import Path

import numpy as np
import trimesh
from scipy import sparse

ROOT = Path(__file__).resolve().parents[1]
SOURCE = "https://raw.githubusercontent.com/makehumancommunity/makehuman/master/makehuman/data/"
BUILD = [  # Lean, with a cyclist's legs.
    ("targets/macrodetails/caucasian-male-young.target", 1),
    ("targets/macrodetails/universal-male-young-averagemuscle-minweight.target", 0.3),
    ("targets/macrodetails/universal-male-young-maxmuscle-minweight.target", 0.4),
    ("targets/macrodetails/universal-male-young-averagemuscle-averageweight.target", 0.15),
    ("targets/macrodetails/universal-male-young-maxmuscle-averageweight.target", 0.15),
    ("targets/macrodetails/proportions/male-young-averagemuscle-minweight-idealproportions.target", 0.3),
    ("targets/macrodetails/proportions/male-young-maxmuscle-minweight-idealproportions.target", 0.4),
]
# In the order of rider.js, which puts the bones of the bicycle before them.
BONES = ["pelvis", "waist", "chest", "neck", "head", "clavL", "clavR", "upperL", "upperR", "foreL", "foreR",
         "handL", "handR", "thighL", "thighR", "shinL", "shinR", "footL", "footR"]
FACE = re.compile("eye|oris|orbicularis|risorius|jaw|tongue|levator|temporalis|special|oculi|head|neck03")
unit = lambda v: v / np.linalg.norm(v)


def owner(name):
    side = name[-1] if name[-2:] in (".L", ".R") else ""
    stem = name.split(".")[0]
    if FACE.search(name):
        return "head"
    for start, bone in [("neck", "neck"), ("clavicle", "clav"), ("shoulder", "clav"), ("upperarm", "upper"),
                        ("lowerarm", "fore"), ("wrist", "hand"), ("metacarpal", "hand"), ("finger", "hand"),
                        ("upperleg", "thigh"), ("lowerleg", "shin"), ("foot", "foot"), ("toe", "foot")]:
        if stem.startswith(start):
            return bone if bone == "neck" else bone + side
    if stem in ("root", "pelvis", "spine05"):
        return "pelvis"
    return "waist" if stem in ("spine04", "spine03") else "chest"


def fetch(cache, path):
    file = cache / Path(path).name
    if not file.exists():
        with urllib.request.urlopen(SOURCE + path, timeout=60) as r:
            file.write_bytes(r.read())
    return file.read_text()


def human(cache):
    points, faces, group = [], [], None
    for line in fetch(cache, "3dobjs/base.obj").splitlines():
        if line.startswith("v "):
            points.append([float(x) for x in line.split()[1:4]])
        elif line.startswith("g "):
            group = line.split()[1]
        elif line.startswith("f ") and group == "body":
            a, b, c, *d = [int(p.split("/")[0]) - 1 for p in line.split()[1:]]
            faces += [[a, b, c]] + ([[a, c, d[0]]] if d else [])
    points = np.array(points)
    for path, share in BUILD:
        for line in fetch(cache, path).splitlines():
            if line.strip() and line[0] != "#":
                i, *d = line.split()
                points[int(i)] += share * np.array([float(x) for x in d])
    # From decimetres facing +z to metres facing -z.
    points = points * [-0.1, 0.1, -0.1]
    joints = {k: points[v].mean(0) for k, v in json.loads(fetch(cache, "rigs/default.mhskel"))["joints"].items()}
    bones = json.loads(fetch(cache, "rigs/default.mhskel"))["bones"]
    ends = {k: (joints[b["head"]], joints[b["tail"]]) for k, b in bones.items()}
    faces = np.array(faces)
    n = faces.max() + 1
    raw = {k: v for k, v in json.loads(fetch(cache, "rigs/default_weights.mhw"))["weights"].items()}
    return points[:n], faces, ends, raw


def frame(origin, up, front):
    """4x4 with y along `up` and -z as close as possible to `front`."""
    y = unit(up)
    z = unit(y * (y @ front) - front)
    m = np.eye(4)
    m[:3, 0], m[:3, 1], m[:3, 2], m[:3, 3] = np.cross(y, z), y, z, origin
    return m


def turn(axis, angle):
    x, y, z = unit(np.asarray(axis, float))
    k = np.array([[0, -z, y], [z, 0, -x], [-y, x, 0]])
    m = np.eye(4)
    m[:3, :3] += np.sin(angle) * k + (1 - np.cos(angle)) * k @ k
    return m


def move(*p):
    m = np.eye(4)
    m[:3, 3] = p
    return m


def standing(ends):
    """Frames of the bones as the model comes, arms half open."""
    f, joint = {}, lambda name, tail=0: ends[name][tail]
    hips = (joint("upperleg01.L") + joint("upperleg01.R")) / 2
    trunk = {"pelvis": hips, "waist": joint("spine04"), "chest": joint("spine02") * 0.6 + joint("spine02", 1) * 0.4,
             "neck": joint("neck01"), "head": joint("head")}
    for name, p in trunk.items():
        f[name] = move(0, p[1], p[2])
    for s, x in (("L", -1), ("R", 1)):
        f["clav" + s] = move(*joint("clavicle." + s))
        a, b, c = joint("upperarm01." + s), joint("lowerarm01." + s), joint("wrist." + s)
        fold = unit(c - b) + unit(a - b)
        f["upper" + s], f["fore" + s] = frame(a, a - b, fold), frame(b, b - c, fold)
        fingers = joint("metacarpal3." + s, 1) - joint("metacarpal3." + s)
        across = joint("metacarpal2." + s, 1) - joint("metacarpal4." + s, 1)
        back = np.cross(fingers, across)
        f["hand" + s] = frame(c, back if back @ [x, 1, 0] > 0 else -back, fingers)
        a, b, c = joint("upperleg01." + s), joint("lowerleg01." + s), joint("foot." + s)
        f["thigh" + s], f["shin" + s] = frame(a, a - b, np.array([0, 0, -1.])), frame(b, b - c, np.array([0, 0, -1.]))
        toes = joint("foot." + s, 1) - c
        f["foot" + s] = frame(c, np.array([0, 1., 0]), np.array([toes[0], 0, toes[2]]))
    return f


def hinge(a, b, l0, l1, bend):
    d = b - a
    far = np.linalg.norm(d)
    d /= far
    along = (far**2 + l0**2 - l1**2) / (2 * far)
    bend = unit(bend - d * (bend @ d))
    return a + d * along + bend * np.sqrt(max(0, l0**2 - along**2))


def seated(f):
    """The same frames in the middle of a pedal stroke, hands on the hoods."""
    size = lambda a, b: np.linalg.norm(f[a][:3, 3] - f[b][:3, 3])
    r = {"pelvis": move(0, 1.075, 0.16) @ turn((1, 0, 0), -0.62)}
    for name, parent, angle in (("waist", "pelvis", -0.2), ("chest", "waist", -0.16), ("neck", "chest", 0.3), ("head", "neck", 0.42)):
        r[name] = r[parent] @ np.linalg.inv(f[parent]) @ f[name] @ turn((1, 0, 0), angle)
    for s, x in (("L", -1), ("R", 1)):
        local = np.linalg.inv(f["chest"])
        r["clav" + s] = r["chest"] @ local @ f["clav" + s] @ turn((0, 1, 0), x * 0.25)
        a = (r["clav" + s] @ np.linalg.inv(f["clav" + s]) @ f["upper" + s])[:3, 3]
        wrist = np.array([x * 0.2, 1.03, -0.47])
        b = hinge(a, wrist, size("upper" + s, "fore" + s), size("fore" + s, "hand" + s), np.array([x * 0.55, -0.8, 0.3]))
        fold = unit(wrist - b) + unit(a - b)
        r["upper" + s], r["fore" + s] = frame(a, a - b, fold), frame(b, b - wrist, fold)
        r["hand" + s] = frame(wrist, np.array([x * 0.75, 0.6, 0]), np.array([0, -0.1, -1.]))
        a = (r["pelvis"] @ np.linalg.inv(f["pelvis"]) @ f["thigh" + s])[:3, 3]
        ankle = np.array([x * 0.105, 0.4, 0.09])
        b = hinge(a, ankle, size("thigh" + s, "shin" + s), size("shin" + s, "foot" + s), np.array([x * 0.05, 0.3, -1.]))
        ahead = np.array([0, 0.3, -1.])
        r["thigh" + s], r["shin" + s] = frame(a, a - b, ahead), frame(b, b - ankle, ahead)
        r["foot" + s] = move(*ankle) @ turn((1, 0, 0), -0.15)
    return r


def quaternion(m):
    w = np.sqrt(max(0, 1 + m[0, 0] + m[1, 1] + m[2, 2])) / 2
    if w > 0.1:
        return np.array([w, (m[2, 1] - m[1, 2]) / 4 / w, (m[0, 2] - m[2, 0]) / 4 / w, (m[1, 0] - m[0, 1]) / 4 / w])
    values, vectors = np.linalg.eigh(m[:3, :3] + m[:3, :3].T)
    return np.concatenate([[w], vectors[:, -1] * np.sqrt(1 - w * w)])


def product(a, b):
    w, x, y, z = np.moveaxis(a, -1, 0)
    W, X, Y, Z = np.moveaxis(b, -1, 0)
    return np.stack([w * W - x * X - y * Y - z * Z, w * X + x * W + y * Z - z * Y,
                     w * Y - x * Z + y * W + z * X, w * Z + x * Y - y * X + z * W], -1)


def bend(points, weights, matrices):
    """Dual quaternions keep the volume of hips and shoulders."""
    real = np.array([quaternion(m) for m in matrices])
    real[real @ real[0] < 0] *= -1
    dual = 0.5 * product(np.concatenate([np.zeros((len(real), 1)), matrices[:, :3, 3]], 1), real)
    q, d = weights @ real, weights @ dual
    size = np.linalg.norm(q, axis=1, keepdims=True)
    q, d = q / size, d / size
    v = q[:, 1:]
    out = points + 2 * np.cross(v, np.cross(v, points) + q[:, :1] * points)
    return out + 2 * (q[:, :1] * d[:, 1:] - d[:, :1] * v + np.cross(v, d[:, 1:]))


def smoother(faces, n):
    e = np.concatenate([faces[:, [0, 1]], faces[:, [1, 2]], faces[:, [2, 0]]])
    a = sparse.coo_matrix((np.ones(len(e)), (e[:, 0], e[:, 1])), (n, n)).tocsr()
    a = ((a + a.T) > 0).astype(float)
    return sparse.diags(1 / np.maximum(1, np.asarray(a.sum(1)).ravel())) @ a


def relax(points, average, amount, rounds):
    """Smooths without shrinking."""
    for _ in range(rounds):
        for step in (0.5, -0.52):
            points = points + step * amount[:, None] * (average @ points - points)
    return points


ramp = lambda x, a, b: (lambda t: t * t * (3 - 2 * t))(np.clip((x - a) / (b - a), 0, 1))


def main():
    cache = Path(sys.argv[1] if len(sys.argv) > 1 else Path(tempfile.gettempdir()) / "climber-cyclist")
    cache.mkdir(parents=True, exist_ok=True)
    points, faces, ends, raw = human(cache)
    n, start = len(points), standing(ends)
    weights = np.zeros((n, len(BONES)))
    curls = {}
    for name, pairs in raw.items():
        i, w = np.array([p for p in pairs if p[0] < n]).reshape(-1, 2).T
        weights[i.astype(int), BONES.index(owner(name))] += w
        if m := re.match(r"finger(\d)-(\d)\.([LR])", name):
            curls[name] = (int(m[1]), int(m[2]), m[3], i.astype(int), w)
    weights /= weights.sum(1, keepdims=True)
    # An even back, without the muscles that the fabric hides.
    average = smoother(faces, n)
    trunk = weights[:, :3].sum(1, keepdims=True)
    share = weights[:, :3] / np.maximum(1e-6, trunk) + (trunk < 1e-6) * [0, 0, 1]
    for _ in range(60):
        share = share + (0.5 * (average @ share - share)) * (trunk > 0.05)
    weights[:, :3] = share * trunk
    of = lambda *names: weights[:, [BONES.index(k) for k in names]].sum(1)

    # Distance along each limb: 0 at the shoulder or hip, then one unit per bone.
    def limbs(points):
        along = lambda a, b: np.clip((points - a) @ (b - a) / ((b - a) @ (b - a)), 0, 1)
        arm, leg = np.zeros(n), np.zeros(n)
        for s in "LR":
            p = [start[k + s][:3, 3] for k in ("upper", "fore", "hand")]
            t = along(p[0], p[1]) + along(p[1], p[2]) + along(p[2], p[2] - start["hand" + s][:3, 2] * 0.18)
            arm = np.where(of("upper" + s, "fore" + s, "hand" + s) > 0.03, t, arm)
            p = [start[k + s][:3, 3] for k in ("thigh", "shin", "foot")]
            t = along(p[0], p[1]) + along(p[1], p[2])
            leg = np.where(of("thigh" + s, "shin" + s, "foot" + s) > 0.03, t, leg)
        return arm, leg

    # Fabric hides the detail of the skin and rests on top of it.
    arm, leg = limbs(points)
    collar = points[:, 1] - start["neck"][1, 3] - 0.35 * (points[:, 2] - start["neck"][2, 3])
    cloth = (1 - ramp(arm, 0.5, 0.56)) * (1 - ramp(leg, 0.7, 0.74)) * (1 - ramp(collar, 0.0, 0.03))
    trunk = cloth * (1 - 0.75 * ramp(leg, 0.15, 0.45)) * (1 - 0.6 * ramp(arm, 0.1, 0.35))
    seat = trunk * ramp(-points[:, 1], -0.27, -0.2) * (1 - ramp(leg, 0.1, 0.35))
    points = relax(relax(points, average, trunk, 40), average, seat, 60)
    # Where the clothes are painted, once smooth.
    rest = points.copy()
    arm, leg = limbs(rest)
    normal = lambda p: trimesh.Trimesh(p, faces, process=False).vertex_normals
    points = points + normal(points) * (0.0045 * cloth + 0.002 * ramp(leg, 1.62, 1.66) + 0.002 * ramp(arm, 1.97, 2.03))[:, None]

    # Close the fingers around the bar, from the tips to the knuckles.
    for joint in (3, 2, 1):
        for name, (finger, k, s, i, w) in curls.items():
            if k != joint:
                continue
            chain = [c for c in curls.values() if c[0] == finger and c[2] == s and c[1] >= joint]
            share = np.zeros(n)
            for c in chain:
                share[c[3]] += c[4]
            hand = start["hand" + s]
            angle = {1: 0.25}.get(finger, (0.62, 0.85, 0.55)[joint - 1])
            pivot = ends[name][0]
            swing = move(*pivot) @ turn(hand[:3, 0], -angle) @ move(*-pivot)
            to = points @ swing[:3, :3].T + swing[:3, 3]
            points += np.clip(share, 0, 1)[:, None] * (to - points)

    pose = seated(start)
    points = bend(points, weights, np.array([pose[b] @ np.linalg.inv(start[b]) for b in BONES]))
    # The deep folds of hips and armpits.
    fold = cloth * np.clip(1.6 * np.maximum(of("pelvis") * of("thighL", "thighR"), of("clavL", "clavR", "chest") * of("upperL", "upperR")) * 4, 0, 1)
    for _ in range(3):
        fold = np.maximum(fold, average @ fold)
    points = relax(points, average, fold, 25)

    # Shade between parts of the body. What nobody can see is left out.
    mesh = trimesh.Trimesh(points, faces, process=False)
    normals = mesh.vertex_normals
    rng = np.random.default_rng(7)
    rays = 192
    d = rng.normal(size=(rays, 3))
    d /= np.linalg.norm(d, axis=1, keepdims=True)
    open_ = np.zeros(n)
    total = np.zeros(n)
    for v in d:
        cosine = normals @ v
        side = np.where(cosine > 0.05)[0]
        hit = mesh.ray.intersects_any(points[side] + normals[side] * 0.002, np.tile(v, (len(side), 1)))
        total[side] += cosine[side]
        open_[side] += cosine[side] * ~hit
    light = open_ / np.maximum(1e-6, total)
    for _ in range(2):
        light = 0.5 * light + 0.5 * (average @ light)
    shoe = rest[:, 1] < start["footL"][1, 3] - 0.02
    keep = ~(shoe[faces].all(1) | (light[faces] < 0.02).all(1))
    faces = faces[keep]
    used = np.unique(faces)
    index = np.zeros(n, int)
    index[used] = np.arange(len(used))
    faces = index[faces]

    top = np.argsort(-weights[used], 1)[:, :4]
    share = np.take_along_axis(weights[used], top, 1)
    share = np.round(share / share.sum(1, keepdims=True) * 255).astype(int)
    share[:, 0] += 255 - share.sum(1)
    count = len(used)
    assert count < 65536 and np.abs(points[used]).max() < 2 and np.abs(rest[used]).max() < 2
    short = lambda a, k: np.round(a * k).astype("<i2").tobytes()
    head = {"vertices": count, "triangles": len(faces), "bones": BONES,
            "rest": {b: [round(float(x), 5) for x in pose[b].T.ravel()] for b in BONES},
            "start": {b: [round(float(x), 5) for x in start[b][:3, 3]] for b in BONES}}
    text = json.dumps(head, separators=(",", ":")).encode()
    text += b" " * (-len(text) % 4)
    blob = b"".join([
        np.uint32(len(text)).tobytes(), text,
        short(points[used], 16000), short(rest[used], 16000), short(np.stack([arm, leg], 1)[used], 8000),
        faces.astype("<u2").tobytes(),
        np.round(normals[used] * 127).astype("i1").tobytes(), np.round(light[used] * 255).astype("u1").tobytes(),
        top.astype("u1").tobytes(), share.astype("u1").tobytes(),
    ])
    out = ROOT / "static/lab/assets/cyclist.bin"
    out.write_bytes(gzip.compress(blob, 9, mtime=0))
    print(f"{count} vertices, {len(faces)} triangles, {out.stat().st_size / 1024:.0f} KB")


main()
