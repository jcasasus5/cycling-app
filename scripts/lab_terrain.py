"""Build 3D landscapes. Input sources and grid conventions in static/lab/sources/geography.md."""

import rasterio
from scipy.spatial import cKDTree
from PIL import Image
from shapely.geometry import Polygon, LineString
from scipy.ndimage import map_coordinates
from collections import defaultdict
from pathlib import Path
import json
import numpy as np
from pyproj import Geod
from scipy.ndimage import gaussian_filter1d, median_filter

src = Path("/tmp/ports")
lab = Path("static/lab")


def features(name):
    return json.loads((src / name).read_text())["features"]


def save(name, data):
    (lab / name).write_text(
        json.dumps(data, separators=(",", ":"), allow_nan=False) + "\n"
    )


def portalet():
    edges = defaultdict(list)
    for way in features("troncon_de_route"):
        p = way["properties"]
        if p["cpx_numero"] != "D934":
            continue
        c = way["geometry"]["coordinates"]
        for line in (c, c[::-1]):
            edges[tuple(line[0][:2])].append((line, p))
    start = (-0.42638445, 42.98798869)
    finish = (-0.41849452, 42.80579356)
    queue = [(start, [])]
    visited = set()
    while queue:
        node, track = queue.pop()
        if node == finish:
            break
        if node in visited:
            continue
        visited.add(node)
        for line, p in edges[node]:
            queue.append((tuple(line[-1][:2]), track + [(line, p)]))
    assert node == finish
    points = []
    for line, p in track:
        points.extend(
            [*xyz, p["largeur_de_chaussee"], int(p["position_par_rapport_au_sol"])]
            for xyz in line[:-1]
        )
    points.append([*line[-1], *points[-1][3:]])
    x, y, z, w, level = np.array(points).T
    dist = np.r_[0, Geod(ellps="WGS84").inv(x[:-1], y[:-1], x[1:], y[1:])[2].cumsum()]
    steps = np.arange(0, dist[-1], 5)
    interp = lambda a: np.interp(steps, dist, a)
    i = np.searchsorted(dist, steps, "right") - 1
    # Roof elevations at tunnel portals can be 10 m above the driving surface.
    keep = (level >= 0) & (np.roll(level, 1) >= 0)
    z = np.interp(dist, dist[keep], z[keep])
    height = gaussian_filter1d(
        median_filter(interp(z), size=9, mode="nearest"), 7, mode="nearest"
    )
    grade = np.gradient(height, 5) * 100
    coords = [
        gaussian_filter1d(interp(a), 0.78, mode="nearest").round(7) for a in (x, y)
    ]
    path = np.column_stack([*coords, height.round(2), grade.round(1)])
    save("portalet.json", path.tolist())
    return path, w[i], level[i]


scale = np.array([81200, 111100])


def carve(z, transform, path, step, stride):
    row, col = np.indices(z.shape)
    x, y = transform * (col * step + 0.5, row * step + 0.5)
    distance, index = cKDTree(path[:, :2] * scale).query(
        np.stack([x, y], axis=-1) * scale
    )
    # Carve the road corridor to keep the coarser terrain below the asphalt.
    weight = np.clip((22 - distance) / 12, 0, 1)
    z += weight * (path[index, 2] - 1.15 - z)
    # The renderer uses a decimated mesh. Lower triangles intersecting the
    # asphalt, including the inside of hairpins where a higher road may be nearby.
    mesh = z[::stride, ::stride]
    samples = np.arange(0, len(path) - 1, 0.2)
    xyz = np.column_stack(
        [np.interp(samples, np.arange(len(path)), a) for a in path.T[:3]]
    )
    tangent = np.gradient(xyz[:, :2], axis=0) * scale
    normal = (
        tangent[:, ::-1]
        * [-1, 1]
        / np.maximum(0.001, np.linalg.norm(tangent, axis=1)[:, None])
    )
    for offset in np.arange(-4, 4.1, 0.5):
        u, v = ~transform * tuple((xyz[:, :2] + normal * offset / scale).T)
        i, j = (u - 0.5) / (step * stride), (v - 0.5) / (step * stride)
        a, b = i.astype(int), j.astype(int)
        dx, dy = i - a, j - b
        h = (
            mesh[b, a] * (1 - np.maximum(dx, dy))
            + mesh[b + 1, a + 1] * np.minimum(dx, dy)
            + mesh[b, a + 1] * np.maximum(dx - dy, 0)
            + mesh[b + 1, a] * np.maximum(dy - dx, 0)
        )
        cut = np.maximum(0, h - xyz[:, 2] + 0.35)
        correction = np.zeros_like(mesh)
        for di, dj in [(0, 0), (1, 0), (0, 1), (1, 1)]:
            np.maximum.at(correction, (b + dj, a + di), cut)
        mesh -= correction

    return np.rint(z * 10).astype("<i2")


def terrain(path, fr):
    if fr:
        transform = rasterio.transform.from_bounds(-0.46, 42.79, -0.36, 43, 2048, 4096)
        raw = np.fromfile(src / "dem", "<f4").reshape(4096, 2048)
        carve(raw[::4, ::4].astype(float), transform, path, 4, 1).tofile(
            lab / "assets/portalet-terrain.bin"
        )
        # Copernicus GLO-30, including the Spanish side of the border.
        lat, lon = np.mgrid[43.09:42.69:400j, -0.61:-0.21:360j]
        ridge = np.zeros(lat.shape)
        for y in [42, 43]:
            mask = lat.astype(int) == y
            with rasterio.open(src / f"{y}.tif") as ds:
                a, b = ~ds.transform * (lon[mask], lat[mask])
                ridge[mask] = map_coordinates(
                    ds.read(1), [b - 0.5, a - 0.5], order=1, mode="nearest"
                )
        ridge.astype("<i2").tofile(lab / "assets/portalet-ridges.bin")
        (lab / "assets/portalet-ortho.jpg").write_bytes((src / "ortho").read_bytes())
    else:
        with rasterio.open("/tmp/ang.tif") as dem:
            raw = dem.read(1)
            transform = dem.transform
            carve(raw[::2, ::2].astype(float), transform, path, 2, 2).tofile(
                lab / "assets/terrain.bin"
            )
        with rasterio.open("/tmp/hill.tif") as hills:
            hills.read(1)[::6, ::6].astype("<i2").tofile(lab / "assets/ridges.bin")

    def sample(xy):
        a, b = ~transform * tuple(xy.T)
        return map_coordinates(
            raw.astype(float, copy=False), [b - 0.5, a - 0.5], order=1
        )

    return sample


def aerial(xy):
    # Local transverse profiles in 45–50 cm PNOA imagery.
    u, v = ((xy - [-5.95, 43.215]) / [0.022, 0.018]).T
    rgb = np.zeros((len(u), 3))
    for i in range(3):
        for j in range(2):
            mask = (np.floor(u) == i) & (np.floor(v) == j)
            image = np.asarray(Image.open(src / f"a{i}{j}.jpg"))
            rgb[mask] = image[
                3999 - ((v[mask] - j) * 4000).astype(int),
                ((u[mask] - i) * 4000).astype(int),
            ]
    return rgb


def lidar(xy, folder=src):
    # Spanish WMTS is shaded, not a floating-point canopy height model.
    x, y = xy.T
    pixels = (
        np.array(
            [(x + 180) / 360, (1 - np.arcsinh(np.tan(np.deg2rad(y))) / np.pi) / 2]
        ).T
        * 65536
        * 256
    ).astype(int)
    rgb = np.zeros((len(x), 3))
    for file in folder.glob("tile*.png"):
        key = list(map(int, file.stem[4:].split("-")))
        mask = (pixels // 256 == key).all(axis=1)
        u, v = (pixels[mask] % 256).T
        rgb[mask] = np.asarray(Image.open(file))[v, u, :3]
    r, g, b = rgb.T
    return np.where((g >= r - 2) & (g - b > 10), np.clip((g - b - 6) * 0.8, 4, 18), 0)


# WGS84 bounds for the near DEM and orthophoto. The skyline extends 0.12°.
boxes = dict(
    navafria=(-3.85, 40.93, -3.77, 41.01),
    morcuera=(-3.85, 40.79, -3.75, 40.86),
    navacerrada=(-4.05, 40.62, -3.98, 40.81),
    aubisque=(-0.45, 42.94, -0.31, 43.01),
    blanque=(-0.63, 43.04, -0.49, 43.11),
)
cols = Path("/tmp/cols")


def climb(name, fr, automatic=False):
    w, s, e, t = boxes[name]

    def source(ext):
        return cols / (name + "." + ext)

    if fr:
        raw = np.fromfile(source("dem"), "<f4").reshape(2048, 3072)
        canopy = np.fromfile(source("trees"), "<f4").reshape(raw.shape)
    else:
        files = (
            [cols / "40.715,40.81.tif", cols / "40.62,40.715.tif"]
            if name == "navacerrada" and not automatic
            else [source("tif")]
        )
        parts = []
        for f in files:
            with rasterio.open(f) as ds:
                parts.append(ds.read(1))
        raw = np.vstack(parts)
        canopy = None

    def sample(xy):
        a, b = (xy - [w, t]).T
        return map_coordinates(
            raw,
            [b * len(raw) / (s - t) - 0.5, a * raw.shape[1] / (e - w) - 0.5],
            order=1,
            output=float,
        )

    route = json.loads(source("route").read_text())["routes"][0]
    line = route["geometry"]["coordinates"]
    if name == "navacerrada" and not automatic:
        line = line[line.index([-4.005816, 40.640592]) :]
    x, y = np.array(line).T
    dist = np.r_[0, Geod(ellps="WGS84").inv(x[:-1], y[:-1], x[1:], y[1:])[2].cumsum()]
    steps = np.arange(0, dist[-1], 5)
    xy = np.array(
        [
            gaussian_filter1d(np.interp(steps, dist, v), 0.72, mode="nearest")
            for v in (x, y)
        ]
    ).T
    z = sample(xy)
    level = np.zeros(len(z))
    width = np.full(len(z), 6.8 if name == "navacerrada" else 5.4)
    if fr:
        refs = ["D934", "D918"] if name == "aubisque" else ["D294"]
        vertices = []
        for feature in json.loads(source("troncon_de_route").read_text())["features"]:
            p = feature["properties"]
            if not automatic and p["cpx_numero"] not in refs:
                continue
            for point in feature["geometry"]["coordinates"]:
                vertices.append(
                    [
                        *point,
                        p["largeur_de_chaussee"] or 5.5,
                        int(p["position_par_rapport_au_sol"]),
                    ]
                )
        v = np.array(vertices, dtype=float).reshape(-1, 5)
        v = v[np.isfinite(v).all(axis=1)]
        d, i = cKDTree(xy * scale).query(v[:, :2] * scale)
        good = (d < 6) & (v[:, 4] >= 0) & (abs(v[:, 2] - z[i]) < 15)
        if not good.any():
            raise ValueError("No hay puntos de carretera válidos en BD TOPO")
        order = np.argsort(i[good])
        anchors = i[good][order]
        nearest = np.interp(steps, steps[anchors], v[good, 2][order])
        z = np.where(
            cKDTree(steps[anchors, None]).query(steps[:, None])[0] < 50, nearest, z
        )
        width = np.interp(steps, steps[anchors], v[good, 3][order]).clip(4, 7.5)
        level = v[cKDTree(v[:, :2] * scale).query(xy * scale)[1], 4]
    h = gaussian_filter1d(
        median_filter(z, 7, mode="nearest"),
        12 if name == "aubisque" else 8 if fr else 6,
        mode="nearest",
    )
    grade = np.gradient(h, 5) * 100
    path = np.column_stack([xy.round(7), h.round(2), grade.round(1)])
    print(
        name,
        steps[-1],
        h[0],
        h[-1],
        np.diff(h).clip(0).sum(),
        grade.min(),
        grade.max(),
        steps[grade.argmax()],
    )
    save(name + ".json", path.tolist())
    nx, ny = (384, 1024) if name == "navacerrada" else (768, 512) if fr else (512, 512)
    transform = rasterio.transform.from_bounds(w, s, e, t, nx, ny)
    j, i = np.indices((ny, nx))
    coords = np.stack(transform * (i + 0.5, j + 0.5), axis=-1)
    mesh = sample(coords.reshape(-1, 2)).reshape(ny, nx)
    carve(mesh, transform, path, 1, 1).tofile(lab / f"assets/{name}-terrain.bin")
    lat, lon = np.mgrid[t + 0.12 : s - 0.12 : 400j, w - 0.12 : e + 0.12 : 360j]
    ridge = np.zeros(lat.shape)
    if automatic and fr:
        for tile in cols.glob("*_*.tif"):
            with rasterio.open(tile) as ds:
                a, b = ~ds.transform * (lon, lat)
                mask = (a >= 0) & (b >= 0) & (a < ds.width) & (b < ds.height)
                ridge[mask] = map_coordinates(
                    ds.read(1), [b[mask] - 0.5, a[mask] - 0.5], order=1, mode="nearest"
                )
    for year in ([] if automatic else [42, 43]) if fr else [0]:
        mask = lat.astype(int) == year if fr else np.ones_like(lat, bool)
        with rasterio.open(src / f"{year}.tif" if fr else source("hill")) as ds:
            a, b = ~ds.transform * (lon[mask], lat[mask])
            ridge[mask] = map_coordinates(
                ds.read(1), [b - 0.5, a - 0.5], order=1, mode="nearest"
            )
    ridge.astype("<i2").tofile(lab / f"assets/{name}-ridges.bin")
    (lab / f"assets/{name}-ortho.jpg").write_bytes(source("jpg").read_bytes())
    return path, width, level, sample, canopy, [w, t, e - w, t - s, nx, ny, 1, 1]


def scenery(name, country=None):
    fr = country == "fr" if country else name in ("portalet", "aubisque", "blanque")
    custom = name in boxes
    grid = None
    if custom:
        path, width, level, sample, canopy, grid = climb(
            name, fr, automatic=bool(country)
        )
    else:
        if fr:
            path, width, level = portalet()
        else:
            path = np.array(json.loads((lab / "angliru.json").read_text()))
            level = np.zeros(len(path))
        sample = terrain(path, fr)
    xy = path[:, :2]
    tree = cKDTree(xy * scale)
    tangent = np.gradient(xy * scale, axis=0)
    right = tangent[:, ::-1] * [1, -1] / np.linalg.norm(tangent, axis=1)[:, None]

    def offset(x):
        return xy + right * x / scale

    if name == "angliru":
        across = np.arange(-5, 5.1, 0.5)
        rgb = aerial(np.vstack([offset(d) for d in across])).reshape(len(across), -1, 3)
        pavement = (
            (np.ptp(rgb, axis=2) < 24)
            & (rgb.mean(axis=2) > 53)
            & (rgb.mean(axis=2) < 210)
        )
        spans = []
        for row in pavement.T:
            runs = np.flatnonzero(np.diff(np.r_[False, row, False])).reshape(-1, 2)
            spans.append(
                next(
                    (
                        (b - a) * 0.5
                        for a, b in runs
                        if a <= 10 < b and 7 <= b - a <= 14
                    ),
                    np.nan,
                )
            )
        good = np.flatnonzero(np.isfinite(spans))
        print("PNOA accepted", len(good), len(path))
        width = median_filter(
            np.interp(np.arange(len(path)), good, np.array(spans)[good]), size=15
        )
    width = gaussian_filter1d(width, 3)
    nodes = {}
    ways = {}
    files = (
        sorted(cols.glob(name + ".map*"))
        if custom
        else ["p80", "p85", "p90", "p95"]
        if fr
        else ["aosm"]
    )
    for file in files:
        for item in json.loads((src / file).read_text())["elements"]:
            if item["type"] == "node":
                nodes[item["id"]] = item
            if item["type"] == "way":
                ways[item["id"]] = item
    buildings = []
    water = []
    signs = []
    walls = np.zeros((2, len(path)), int)

    def building(coords, h):
        poly = Polygon(np.array(coords)[:, :2] * scale).simplify(0.55)
        if poly.is_empty or poly.area < 14:
            return
        center = np.array(poly.centroid.coords[0])
        distance, index = tree.query(center)
        if distance > 125 or poly.distance(road) < 3.7:
            return
        ring = np.array(poly.exterior.coords[:-1]) / scale
        buildings.append(
            [
                round(h or 6, 1),
                round(
                    float(
                        path[index, 2]
                        if distance < 17
                        else sample(center[None, :] / scale)[0]
                    ),
                    1,
                ),
                ring.round(7).tolist(),
            ]
        )

    road = LineString(xy * scale)
    if fr:
        for i in (
            features(cols / (name + ".batiment")) if custom else features("batiment")
        ):
            for poly in i["geometry"]["coordinates"]:
                building(poly[0], i["properties"]["hauteur"])
        for i in [] if custom else features("surface_hydrographique"):
            if i["properties"]["nature"] != "Retenue-barrage":
                continue
            for poly in i["geometry"]["coordinates"]:
                ring = np.array(poly[0])
                lake = Polygon(ring[:, :2] * scale)
                if lake.distance(road) < 500:
                    water.append(
                        [
                            round(float(np.median(ring[:, 2])), 1),
                            (np.array(lake.simplify(1.5).exterior.coords[:-1]) / scale)
                            .round(7)
                            .tolist(),
                        ]
                    )
    for item in ways.values():
        tags = item.get("tags", {})
        barrier = tags.get("barrier")
        cover = (
            tags.get("tunnel")
            if (country and tags.get("highway"))
            or tags.get("ref") in ("D 934", "D 918", "D 294", "M-601", "M-637", "M-611")
            else None
        )
        if not (barrier or cover or (not fr and "building" in tags)):
            continue
        line = np.array([[nodes[n]["lon"], nodes[n]["lat"]] for n in item["nodes"]])
        if "building" in tags and not fr and len(line) > 3:
            building(line, 6)
        if barrier not in ["wall", "retaining_wall", "guard_rail"] and not cover:
            continue
        geom = LineString(line * scale)
        for d in np.arange(0, geom.length + 1, 1):
            p = np.array(geom.interpolate(d).coords[0])
            dist, i = tree.query(p)
            if dist > 8:
                continue
            if cover:
                level[i] = -2 if cover == "avalanche_protector" else -1
            else:
                walls[int((p - xy[i] * scale) @ right[i] > 0), i] = (
                    1 if barrier == "guard_rail" else 2
                )
    for item in nodes.values():
        tags = item.get("tags", {})
        label = (
            tags.get("name")
            if tags.get("traffic_sign") == "city_limit"
            else tags.get("maxspeed")
            if tags.get("traffic_sign") == "maxspeed"
            else "!"
            if tags.get("hazard") == "falling_rocks"
            else None
        )
        if tags.get("barrier") == "cattle_grid":
            label = "grid"
        if not label:
            continue
        dist, i = tree.query(np.array([item["lon"], item["lat"]]) * scale)
        if dist < 7:
            signs.append([int(i) * 5, label])
    houses = cKDTree(
        np.array([np.mean(ring, axis=0) for _, _, ring in buildings]).reshape(-1, 2)
        * scale
    )
    urban = houses.query(xy * scale, k=2)[0][:, 1] < 34
    rows = [np.rint(width * 100), level]
    if fr and not custom:
        canopy = np.fromfile(src / "trees", "<f4").reshape(4096, 2048)
    for k, side in enumerate([-1, 1]):
        rise = gaussian_filter1d(sample(offset(side * 15)) - path[:, 2], 2)
        rows.extend([np.rint(rise * 10), walls[k]])
        for distance in [8, 17, 29]:
            coords = offset(side * distance)
            if fr and custom:
                w, s, e, t = boxes[name]
                a, b = (coords - [w, t]).T
                height = canopy[
                    (b * 2048 / (s - t)).astype(int), (a * 3072 / (e - w)).astype(int)
                ]
            elif fr:
                a, b = (coords - [-0.46, 43]).T
                height = canopy[
                    (b * (-4096 / 0.21)).astype(int), (a * 2048 / 0.1).astype(int)
                ]
            else:
                height = lidar(coords, cols if custom else src)
            height = np.where(
                (height > 3)
                & (tree.query(coords * scale)[0] > 5)
                & (houses.query(coords * scale)[0] > 10),
                height,
                0,
            )
            rows.append(np.rint(height.clip(0, 24)))
    rows.append(urban)
    data = np.array(rows).T.astype(int)
    print(
        name,
        len(buildings),
        len(water),
        signs,
        np.unique(level, return_counts=True),
        np.unique(data[:, 0], return_counts=True)[0][::20],
        np.count_nonzero(data[:, [4, 5, 6, 9, 10, 11]]),
    )
    save(
        name + "-scene.json",
        dict(
            rows=data.tolist(),
            buildings=buildings,
            water=water,
            signs=signs,
            **({"grid": grid} if grid else {}),
        ),
    )


if __name__ == "__main__":
    import sys

    for name in sys.argv[1:] or ["portalet", "angliru"]:
        scenery(name)
