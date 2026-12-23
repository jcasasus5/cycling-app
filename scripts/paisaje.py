"""Relief, land cover and horizon colour for the 3D climbs.

Works on an already generated climb: it reads <id>.json and <id>-scene.json, never
writes the altimetry, and adds <id>-relief.bin, <id>-light.webp, <id>-cover.webp and
<id>-horizon.jpg.
Formats and sources in static/lab/sources/geography.md.
"""

import gzip
import json
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO
from pathlib import Path

import numpy as np
import rasterio
from PIL import Image
from rasterio.windows import from_bounds
from scipy.ndimage import gaussian_filter, map_coordinates, maximum_filter, zoom
from scipy.spatial import cKDTree
from shapely import contains_xy
from shapely.geometry import Polygon

SCALE = np.array([81200, 111100])
# Distances from the edge of the asphalt to each vertex of the roadside section.
LATERAL = np.array([0.0, 0.6, 1.5, 2.8, 4.5, 7.0, 10.5, 15.0, 21.0, 28.0])
CELL = 10
MARGIN = 0.12
# Azimuth and elevation of the sun for each light. Keep in step with engine/light.js.
SUNS = ((120, 40), (262, 20))
WORLDCOVER = "https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_{}{:02}{}{:03}_Map.tif"
CANOPY = "https://dataforgood-fb-data.s3.amazonaws.com/forests/v1/alsgedi_global_v6_float/chm/{}.tif"
SENTINEL = "https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/GoogleMapsCompatible/{}/{}/{}.jpg"


def smoothstep(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def biome(lon, lat):
    """Dominant species by altitude and lithology for the massif of the climb."""
    if lat > 42.2 and lon > -2:
        # Pyrenees and Alps: oak and ash, then beech and fir, then pasture.
        return dict(
            conifer="fir", share=[[600, 0.04], [1000, 0.35], [1500, 0.75]],
            rock="limestone", meadow="alpine",
        )
    if lat > 42.4:
        return dict(conifer="fir", share=[[0, 0.02]], rock="limestone", meadow="atlantic")
    # Pyrenean oak and holm oak below the Scots pine belt.
    return dict(
        conifer="pine", share=[[950, 0.1], [1150, 0.55], [1350, 0.97]],
        rock="granite", meadow="dry",
    )


class Dem:
    """Elevation in geographic coordinates, sampled at pixel centres."""

    def __init__(self, raw, west, north, width, height):
        self.raw = raw.astype(float)
        self.box = west, north, width, height

    @classmethod
    def tif(cls, *paths):
        parts, boxes = [], []
        for path in paths:
            with rasterio.open(path) as ds:
                parts.append(ds.read(1))
                boxes.append(ds.bounds)
        raw = np.vstack(parts)
        if np.issubdtype(raw.dtype, np.integer) or np.allclose(raw[::7], raw[::7].round()):
            # Whole metres show up as terraces under raking light.
            raw = gaussian_filter(raw.astype(float), 1.1)
        top, low = max(b.top for b in boxes), min(b.bottom for b in boxes)
        return cls(raw, boxes[0].left, top, boxes[0].right - boxes[0].left, top - low)

    def __call__(self, xy):
        west, north, width, height = self.box
        ny, nx = self.raw.shape
        x, y = np.asarray(xy).T
        return map_coordinates(
            self.raw,
            [(north - y) * ny / height - 0.5, (x - west) * nx / width - 0.5],
            order=1, mode="nearest",
        )


def pack(*arrays):
    """Horizontal deltas split into byte planes compress to about half the size."""
    out = []
    for a in arrays:
        a = np.asarray(a)
        assert a.min() >= -32768 and a.max() <= 32767
        a = a.astype("<i2")
        delta = np.diff(a, axis=1, prepend=np.zeros((len(a), 1), "<i2")).astype("<i2")
        out.append(delta.tobytes()[0::2] + delta.tobytes()[1::2])
    return gzip.compress(b"".join(out), 9, mtime=0)


def unpack(blob, *shapes):
    raw, at, out = gzip.decompress(blob), 0, []
    for shape in shapes:
        n = int(np.prod(shape))
        low = np.frombuffer(raw, "u1", n, at).astype("<u2")
        high = np.frombuffer(raw, "u1", n, at + n).astype("<u2")
        out.append(np.cumsum((low | high << 8).astype("<i2").reshape(shape), axis=1, dtype="<i2"))
        at += 2 * n
    assert at == len(raw)
    return out


class Road:
    """Same curve and same normals as route() in engine/land.js."""

    def __init__(self, path, rows):
        self.p = np.column_stack([path[:, :2] * SCALE, path[:, 2]])
        self.half = rows[:, 0] / 200
        self.level = rows[:, 1]
        self.n = len(path)

    def __call__(self, m):
        i = np.clip(np.floor(m / 5).astype(int), 0, self.n - 2)
        t = (m / 5 - i)[:, None]
        b, c = self.p[i], self.p[i + 1]
        a = np.where((i > 0)[:, None], self.p[np.maximum(i - 1, 0)], 2 * b - c)
        d = np.where((i + 2 < self.n)[:, None], self.p[np.minimum(i + 2, self.n - 1)], 2 * c - b)
        curve = b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)))
        return np.where((t < 0) | (t > 1), b + (c - b) * t, curve)

    def right(self, m):
        d = (self(m + 2.5) - self(m - 2.5))[:, :2]
        return d[:, ::-1] * [1, -1] / np.maximum(1e-6, np.linalg.norm(d, axis=1))[:, None]

    def width(self, m):
        return np.interp(m / 5, np.arange(self.n), self.half)


class Ground:
    """Natural relief with the cut and fill of the road blended in."""

    def __init__(self, dem, road):
        self.dem = dem
        m = np.arange(0, (road.n - 1) * 5 + 0.1, 1.0)
        self.xyz = road(m)
        self.half = road.width(m)
        # Bridges and covered stretches leave the ground alone.
        self.apart = road.level[np.minimum((m / 5).astype(int), road.n - 1)] != 0
        self.tree = cKDTree(self.xyz[:, :2])

    def __call__(self, xy):
        natural = self.dem(xy / SCALE)
        d, k = self.tree.query(xy, k=24, distance_upper_bound=45)
        near = np.isfinite(d[:, 0])
        out = natural.copy()
        if near.any():
            dist, idx = d[near], np.minimum(k[near], len(self.xyz) - 1)
            weight = np.where(np.isfinite(dist) & ~self.apart[idx], 1 / np.maximum(dist, 0.3) ** 4, 0)
            total = weight.sum(1)
            rest = ((self.xyz[idx, 2] - natural[near, None]) * weight).sum(1) / np.maximum(total, 1e-12)
            edge = dist[:, 0] - self.half[idx[:, 0]]
            # Deeper cuts need a longer slope.
            width = np.clip(np.abs(rest) * 0.95 + 3.2, 4, 19)
            blend = (1 - smoothstep(0.5, width, edge)) * (total > 0) * ~self.apart[idx[:, 0]]
            out[near] += blend * rest
        return out, d[:, 0]


STATION = 2.5
ROOF = 5.4


def relief(dem, far, path, scene):
    west, north, width, height = scene["grid"][:4]
    nx, ny = (max(64, int(round(v * s / CELL))) for v, s in ((width, SCALE[0]), (height, SCALE[1])))
    road = Road(path, np.array(scene["rows"]))
    ground = Ground(dem, road)
    lon = west + (np.arange(nx) + 0.5) * width / nx
    lat = north - (np.arange(ny) + 0.5) * height / ny
    grid = np.stack(np.meshgrid(lon, lat), -1).reshape(-1, 2)
    # Average the finer source over each cell.
    jitter = np.array([(a, b) for a in (-0.3, 0.3) for b in (-0.3, 0.3)]) * [width / nx, height / ny]
    mesh = np.mean([dem(grid + j) for j in jitter], axis=0).reshape(ny, nx)

    def spot(xy):
        u = np.clip((xy[..., 0] / SCALE[0] - west) * nx / width - 0.5, 0, nx - 1.01)
        v = np.clip((north - xy[..., 1] / SCALE[1]) * ny / height - 0.5, 0, ny - 1.01)
        a, b = u.astype(int), v.astype(int)
        return a, b, u - a, v - b

    m = np.arange(2 * (road.n - 1) + 1) * STATION
    centre, right, half = road(m), road.right(m), road.width(m)
    level = road.level[np.minimum((m / 5).astype(int), road.n - 1)]
    dense = np.arange(0, LATERAL[-1] + 0.1, 1.0)
    section = np.zeros((len(m), 2, len(LATERAL)))
    reach = np.zeros((len(m), 2))
    natural_axis = dem(centre[:, :2] / SCALE)
    for k, side in enumerate((-1, 1)):
        lateral = half[:, None] + dense
        xy = centre[:, None, :2] + side * right[:, None] * lateral[..., None]
        h, d = ground(xy.reshape(-1, 2))
        h, d = h.reshape(lateral.shape), d.reshape(lateral.shape)
        # Stop where another bend is closer, slightly past the midline.
        stop = d < lateral - 0.9
        # On the inside of a bend, stop before neighbouring sections cross.
        ahead = np.einsum("ijk,ik->ij", np.gradient(xy, axis=0), np.stack([-right[:, 1], right[:, 0]], 1))
        stop |= ahead < 0.16 * STATION
        limit = np.where(stop.any(1), dense[np.maximum(stop.argmax(1) - 1, 0)] + 0.5, LATERAL[-1])
        # Neighbouring sections may not differ abruptly or their triangles would fold.
        for _ in range(3):
            limit = np.minimum(limit, np.r_[limit[1:], limit[-1]] + 3)
            limit = np.minimum(limit, np.r_[limit[0], limit[:-1]] + 3)
        limit = np.maximum(limit, 0.6)
        reach[:, k] = limit
        for i in range(len(m)):
            section[i, k] = np.interp(np.minimum(LATERAL, limit[i]), dense, h[i])
        plain = level == 0
        section[plain, k, 0] = centre[plain, 2]
        # The ground of a bridge passes below the deck.
        section[level > 0, k] = np.minimum(section[level > 0, k], centre[level > 0, 2, None] - 0.3)
        # Tunnels keep the hill above the lining. Galleries, only on the uphill side.
        uphill = natural_axis + 0 * half <= dem(xy[:, 15] / SCALE) + 0.5
        covered = (level == -1) | ((level == -2) & uphill)
        roof = np.maximum(section[covered][:, k], centre[covered, 2, None] + ROOF)
        section[covered, k] = roof
        section[level < 0, k, :2] = centre[level < 0, 2, None]
        open_side = (level == -2) & ~uphill
        slope = 1 - smoothstep(2, 14, LATERAL)[None]
        section[open_side, k] += slope * np.minimum(0, centre[open_side, 2, None] - section[open_side, k])
    # Lower the coarse mesh wherever it would pierce the road or its verge.
    fine = np.arange(0, (road.n - 1) * 5, 1.25)
    f = np.minimum(fine / STATION, len(m) - 1.001)
    i, t = f.astype(int), (f % 1)[:, None]
    c, r, w = road(fine), road.right(fine), road.width(fine)
    spots, tops = [], []
    for k, side in enumerate((-1, 1)):
        lines = section[i, k] * (1 - t) + section[np.minimum(i + 1, len(m) - 1), k] * t
        limit = reach[i, k]
        for x in np.arange(0, 13.1, 1.0):
            keep = x <= limit
            row = np.array([np.interp(x, LATERAL, line) for line in lines[keep]])
            spots.append(c[keep, :2] + side * r[keep] * (w[keep] + x)[:, None])
            tops.append(row - 0.4)
    for x in np.linspace(-1, 1, 7):
        spots.append(c[:, :2] + r * (w * x)[:, None])
        tops.append(c[:, 2] - 0.7)
    spots, tops = np.vstack(spots), np.hstack(tops)
    at = spot(spots)
    for _ in range(4):
        cut = np.maximum(0, sample_mesh(mesh, *at) - tops)
        fix = np.zeros_like(mesh)
        for di, dj in ((0, 0), (1, 0), (0, 1), (1, 1)):
            np.maximum.at(fix, (at[1] + dj, at[0] + di), cut)
        mesh -= fix
    # Far from the asphalt the section turns into the mesh and tucks under it.
    for k, side in enumerate((-1, 1)):
        lateral = np.minimum(LATERAL, reach[:, k, None])
        xy = centre[:, None, :2] + side * right[:, None] * (half[:, None] + lateral)[..., None]
        rim = sample_mesh(mesh, *spot(xy))
        weight = smoothstep(13, 27, LATERAL) * (reach[:, k, None] >= LATERAL)
        section[:, k] = section[:, k] * (1 - weight) + (rim + 0.25 * (1 - weight) - 0.3 * (LATERAL > 27)) * weight
        cutoff = reach[:, k, None] < LATERAL
        section[:, k] -= 0.25 * cutoff

    lat, lon = np.mgrid[north + MARGIN : north - height - MARGIN : 400j, west - MARGIN : west + width + MARGIN : 360j]
    ridge = far(np.stack([lon, lat], -1).reshape(-1, 2)).reshape(lat.shape)
    offsets = np.rint((section - centre[:, None, None, 2]) * 100).clip(-32000, 32000)
    table = np.concatenate([offsets.reshape(len(m), -1), np.rint(reach * 100)], axis=1)
    return pack(np.rint(mesh * 10), np.rint(ridge), table.T), mesh, ridge


def sample_mesh(mesh, a, b, dx, dy):
    return (
        mesh[b, a] * (1 - np.maximum(dx, dy))
        + mesh[b + 1, a + 1] * np.minimum(dx, dy)
        + mesh[b, a + 1] * np.maximum(dx - dy, 0)
        + mesh[b + 1, a] * np.maximum(dy - dx, 0)
    )


def sunlight(mesh, ridge, scene):
    """Shadows cast by the mountains for both suns, and how much sky each spot sees."""
    west, north, width, height = scene["grid"][:4]
    ny, nx = mesh.shape
    # The skyline fills the margin so that peaks outside the box also cast shadows.
    step = 20.0
    px, py = MARGIN * SCALE / step
    w, h = int(width * SCALE[0] / step + 2 * px), int(height * SCALE[1] / step + 2 * py)
    y, x = np.mgrid[:h, :w].astype(float)
    field = map_coordinates(ridge.astype(float), [y / h * 399, x / w * 359], order=1)
    u, v = (x - px) * step / (width * SCALE[0]), (y - py) * step / (height * SCALE[1])
    inside = (u > 0) & (u < 1) & (v > 0) & (v < 1)
    field[inside] = map_coordinates(mesh, [v[inside] * ny - 0.5, u[inside] * nx - 0.5], order=1, mode="nearest")
    tx, ty = nx // 2 * 2, ny // 2 * 2
    j, i = np.mgrid[:ty, :tx]
    gx, gy = px + (i + 0.5) / tx * width * SCALE[0] / step, py + (j + 0.5) / ty * height * SCALE[1] / step
    base = map_coordinates(mesh, [(j + 0.5) / ty * ny - 0.5, (i + 0.5) / tx * nx - 0.5], order=1, mode="nearest") + 1.5

    def skyline(azimuth, reach=6500):
        a = np.deg2rad(azimuth)
        best = np.full(base.shape, -1.0)
        distance = step * 0.75
        while distance < reach:
            d = distance / step
            z = map_coordinates(field, [gy - np.cos(a) * d, gx + np.sin(a) * d], order=1, mode="nearest")
            best = np.maximum(best, (z - base) / distance)
            distance *= 1.17
        return np.arctan(best)

    out = []
    for azimuth, elevation in SUNS:
        gap = np.deg2rad(elevation) - skyline(azimuth)
        out.append(smoothstep(-0.012, 0.03, gap))
    sky = np.mean([1 - np.sin(np.maximum(0, skyline(a, 1800))) for a in range(0, 360, 30)], axis=0)
    out.append(sky)
    blob = BytesIO()
    data = np.rint(np.stack(out, -1) * 31) / 31 * 255
    Image.fromarray(data.astype("u1")).save(blob, "WEBP", lossless=True, method=6)
    return blob.getvalue()


def landcover(lon, lat, fetch, cache):
    """ESA WorldCover classes. Reads only the window it needs from the public COG."""
    out = np.zeros(lon.shape, "u1")
    tiles = set(zip((np.floor(lat / 3) * 3).astype(int).ravel(), (np.floor(lon / 3) * 3).astype(int).ravel()))
    for south, west in tiles:
        mask = (np.floor(lat / 3) * 3 == south) & (np.floor(lon / 3) * 3 == west)
        url = WORLDCOVER.format("N" if south >= 0 else "S", abs(south), "E" if west >= 0 else "W", abs(west))
        x, y = lon[mask], lat[mask]
        file = cache / f"worldcover{south}_{west}.npz"
        if not file.exists():
            with rasterio.open("/vsicurl/" + url) as ds:
                pad = 0.002
                window = from_bounds(x.min() - pad, y.min() - pad, x.max() + pad, y.max() + pad, ds.transform)
                window = window.round_offsets().round_lengths()
                t = ds.window_transform(window)
                np.savez_compressed(file, z=ds.read(1, window=window, boundless=True), t=np.array(t)[:6])
        saved = np.load(file)
        a, b = ~rasterio.Affine(*saved["t"]) * (x, y)
        z = saved["z"]
        out[mask] = z[np.clip(b.astype(int), 0, len(z) - 1), np.clip(a.astype(int), 0, z.shape[1] - 1)]
    return out


def treetops(box, cache):
    """Canopy height at 4 m from the 1 m map of Meta and WRI, read in parallel strips."""
    file = cache / "canopy.npz"
    if file.exists():
        return np.load(file)["z"]
    west, north, width, height = box
    n = 2.0**9
    mx = lambda lon: (np.asarray(lon) + 180) / 360 * n
    my = lambda lat: (1 - np.arcsinh(np.tan(np.deg2rad(lat))) / np.pi) / 2 * n
    ny, nx = int(height * SCALE[1] / 4), int(width * SCALE[0] / 4)
    out = np.zeros((ny, nx), "u1")
    u = mx(west + (np.arange(nx) + 0.5) * width / nx)
    v = my(north - (np.arange(ny) + 0.5) * height / ny)

    def strip(job):
        tx, ty, a, b = job
        key = "".join(str((tx >> i & 1) + 2 * (ty >> i & 1)) for i in range(8, -1, -1))
        cols = np.flatnonzero(np.floor(u) == tx)
        x, y = (u[cols] - tx) * 65536, (v[a:b] - ty) * 65536
        x0, y0 = int(x.min()), int(y.min())
        with rasterio.open("/vsicurl/" + CANOPY.format(key)) as ds:
            raw = ds.read(1, window=((y0, int(y.max()) + 1), (x0, int(x.max()) + 1)))
        # Crowns are narrower than a cell, so keep the tallest sample of each one.
        top = maximum_filter(np.where(raw > 60, 0, raw), 3)
        out[np.ix_(np.arange(a, b), cols)] = top[np.ix_(y.astype(int) - y0, x.astype(int) - x0)]

    jobs = []
    for ty in np.unique(np.floor(v)).astype(int):
        rows = np.flatnonzero(np.floor(v) == ty)
        for tx in np.unique(np.floor(u)).astype(int):
            for part in np.array_split(rows, max(1, len(rows) // 90)):
                jobs.append((tx, ty, part[0], part[-1] + 1))
    with ThreadPoolExecutor(12) as pool:
        list(pool.map(strip, jobs))
    np.savez_compressed(file, z=out)
    return out


def cover(scene, ortho, canopy, fetch, cache):
    west, north, width, height = scene["grid"][:4]
    nx, ny = (int(round(v * s / 7)) for v, s in ((width, SCALE[0]), (height, SCALE[1])))
    fine = 2
    lon, lat = np.meshgrid(
        west + (np.arange(nx * fine) + 0.5) * width / nx / fine,
        north - (np.arange(ny * fine) + 0.5) * height / ny / fine,
    )
    classes = landcover(lon, lat, fetch, cache)
    shrink = lambda a: a.reshape(ny, fine, nx, fine).mean((1, 3))
    share = lambda k: gaussian_filter(shrink((classes == k).astype(float)), 0.6)
    image = ortho.convert("RGB").resize((nx, ny), Image.BOX)
    rgb = np.asarray(image, float) / 255
    luma = rgb @ [0.3, 0.59, 0.11]
    if canopy is None:
        canopy = treetops(scene["grid"][:4], cache)
    ch, cw = canopy.shape
    top = maximum_filter(np.where(np.isfinite(canopy), canopy, 0).clip(0, 45), (max(1, ch // ny) + 1, max(1, cw // nx) + 1))
    top = zoom(top, (ny / ch, nx / cw), order=1, grid_mode=True, mode="nearest")
    trees = np.where(top > 2.5, top, 0) * (1 - np.clip(share(50) * 1.6, 0, 1)) * (share(80) < 0.4)
    spread = rgb.max(2) - rgb.min(2)
    bare = np.clip(share(60) + share(70) + 0.6 * share(100), 0, 1)
    rock = np.clip(bare + smoothstep(0.45, 0.7, luma) * smoothstep(0.16, 0.05, spread) * (1 - share(50)) * (1 - share(40)), 0, 1)
    shrub = np.clip(share(20) + 0.12 * share(30), 0, 1) * (trees < 3)
    water = share(80)
    data = np.stack([trees * 8, np.where(water > 0.5, 255, shrub * 150), rock * 255], -1)
    out = BytesIO()
    # Sixteen levels per channel are enough and keep the lossless file small.
    Image.fromarray((np.rint(data.clip(0, 255) / 15) * 15).astype("u1")).save(out, "WEBP", lossless=True, method=6)
    return out.getvalue(), (trees > 3).mean(), (water > 0.5).mean()


def horizon(scene, ortho, fetch, cache, zoom_level=13):
    west, north, width, height = scene["grid"][:4]
    size = 2048
    lat, lon = np.mgrid[north + MARGIN : north - height - MARGIN : size * 1j, west - MARGIN : west + width + MARGIN : size * 1j]
    n = 256 * 2**zoom_level
    x = (lon + 180) / 360 * n
    y = (1 - np.arcsinh(np.tan(np.deg2rad(lat))) / np.pi) / 2 * n
    x0, y0 = int(x.min() // 256), int(y.min() // 256)
    x1, y1 = int(x.max() // 256), int(y.max() // 256)
    mosaic = np.zeros(((y1 - y0 + 1) * 256, (x1 - x0 + 1) * 256, 3))

    def tile(key):
        i, j = key
        file = fetch(cache / f"s2-{zoom_level}-{j}-{i}.jpg", SENTINEL.format(zoom_level, j, i))
        mosaic[(j - y0) * 256 : (j - y0 + 1) * 256, (i - x0) * 256 : (i - x0 + 1) * 256] = np.asarray(Image.open(file).convert("RGB"))

    with ThreadPoolExecutor(4) as pool:
        list(pool.map(tile, [(i, j) for i in range(x0, x1 + 1) for j in range(y0, y1 + 1)]))
    out = np.stack([map_coordinates(mosaic[..., c], [y - y0 * 256 - 0.5, x - x0 * 256 - 0.5], order=1, mode="nearest") for c in range(3)], -1)
    # Match the aerial photograph where both images overlap.
    inside = (lon > west) & (lon < west + width) & (lat < north) & (lat > north - height)
    near = np.asarray(ortho.convert("RGB").resize((256, 256), Image.BOX), float).reshape(-1, 3)
    far = out[inside]
    good = near.min(1) < 245
    gain = np.clip(near[good].std(0) / far.std(0), 0.6, 1.5)
    out = (out - far.mean(0)) * gain + near[good].mean(0)
    blob = BytesIO()
    Image.fromarray(out.clip(0, 255).astype("u1")).save(blob, "JPEG", quality=76, optimize=True, progressive=True)
    return blob.getvalue()


def build(folder, key, dem, far, canopy, fetch, cache, ortho=None):
    folder, cache = Path(folder), Path(cache)
    cache.mkdir(parents=True, exist_ok=True)
    path = np.array(json.loads((folder / f"{key}.json").read_text()))
    file = folder / f"{key}-scene.json"
    scene = json.loads(file.read_text())
    assert len(scene["rows"]) == len(path)
    photo = Image.open(ortho or folder / f"assets/{key}-ortho.jpg")
    blob, mesh, ridge = relief(dem, far, path, scene)
    size = mesh.shape[::-1]
    scene["grid"] = [*scene["grid"][:4], *size]
    (folder / f"assets/{key}-light.webp").write_bytes(sunlight(mesh, ridge, scene))
    scene["biome"] = biome(*path[:, :2].mean(0))
    (folder / f"assets/{key}-relief.bin").write_bytes(blob)
    image, forest, water = cover(scene, photo, canopy, fetch, cache)
    (folder / f"assets/{key}-cover.webp").write_bytes(image)
    (folder / f"assets/{key}-horizon.jpg").write_bytes(horizon(scene, photo, fetch, cache))
    file.write_text(json.dumps(scene, separators=(",", ":"), allow_nan=False) + "\n")
    print(f"{key} · malla {size[0]} × {size[1]} · relieve {len(blob) / 1e6:.2f} MB · bosque {forest:.0%} · agua {water:.1%}")
    return scene
