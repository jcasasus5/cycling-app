"""Generate and review 3D climbs locally. Run with uv run scripts/puertos.py --help."""

# /// script
# requires-python = ">=3.12,<3.14"
# dependencies = ["numpy", "rasterio", "shapely", "scipy", "pillow", "pyproj", "requests", "playwright"]
# ///
import argparse
import hashlib
import json
import re
import shutil
import sys
import time
import unicodedata
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import urlencode, urlparse

import lab_terrain as terrain
import paisaje
import numpy as np
import rasterio
import requests
from PIL import Image
from playwright.sync_api import Error as BrowserError
from playwright.sync_api import sync_playwright
from rasterio.merge import merge

ROOT = Path(__file__).resolve().parents[1]
LAB = ROOT / "static/lab"
CATALOG = LAB / "catalog.json"
WORK = ROOT / "data/puertos"
AGENT = "Climber3D/1.0 (https://github.com/jcasasus5/cycling-app)"
COUNTRIES = {"es": (-9.6, 35.8, 3.5, 44), "fr": (-5.3, 42, 8.4, 51.3)}


def check(condition, message):
    if not condition:
        raise ValueError(message)


def fetch(path, url):
    if path.exists():
        return path
    for attempt in range(3):
        try:
            response = requests.get(
                url, headers={"User-Agent": AGENT}, timeout=(10, 90)
            )
            response.raise_for_status()
            body = response.content
            check(
                body and not body.lstrip().startswith(b"<"),
                f"Respuesta inesperada en {path.name}: {body[:180]}",
            )
            if path.suffix in (".png", ".jpg"):
                from io import BytesIO

                Image.open(BytesIO(body)).verify()
            elif path.suffix in (".dem", ".trees"):
                check(len(body) == 3072 * 2048 * 4, f"Raster incompleto: {path.name}")
            elif path.suffix not in (".tif", ".hill"):
                json.loads(body)
            temp = path.with_suffix(path.suffix + ".part")
            temp.write_bytes(body)
            temp.replace(path)
            return path
        except requests.RequestException as exc:
            if attempt == 2 or (
                exc.response is not None and exc.response.status_code < 500
            ):
                raise
            time.sleep(2 ** (attempt + 1))


def locate(value, country):
    if re.fullmatch(r"-?\d+(?:\.\d+)?,\s*-?\d+(?:\.\d+)?", value):
        x, y = map(float, value.split(","))
    else:
        cache = WORK / "places"
        cache.mkdir(parents=True, exist_ok=True)
        query = urlencode(
            {"q": value, "format": "jsonv2", "countrycodes": country, "limit": 1}
        )
        file = cache / (hashlib.sha256(query.encode()).hexdigest() + ".json")
        if not file.exists():
            time.sleep(1.1)
        results = json.loads(
            fetch(
                file, "https://nominatim.openstreetmap.org/search?" + query
            ).read_text()
        )
        check(results, f"No se encontró {value}. Usa longitud,latitud.")
        x, y = float(results[0]["lon"]), float(results[0]["lat"])
        print(value, "→", results[0]["display_name"], x, y)
    w, s, e, t = COUNTRIES[country]
    check(w < x < e and s < y < t, "Punto fuera de cobertura. Orden: longitud,latitud.")
    return x, y


def relief(path, bounds, resolution):
    """Split long climbs into smaller IGN coverages and mosaic in geographic space."""
    if path.exists():
        return
    from contextlib import ExitStack

    w, s, e, t = bounds
    # Keep both dimensions of each request below approximately 2700 pixels.
    span = 0.11 if resolution == 5 else 0.5

    def edges(a, b):
        return np.linspace(a, b, int(np.ceil((b - a) / span)) + 1)

    paths = []
    for y0, y1 in zip(edges(s, t), edges(s, t)[1:]):
        for x0, x1 in zip(edges(w, e), edges(w, e)[1:]):
            url = f"https://servicios.idee.es/wcs-inspire/mdt?service=WCS&version=2.0.1&request=GetCoverage&coverageId=Elevacion4258_{resolution}&subset=Lat({y0:.6f},{y1:.6f})&subset=Long({x0:.6f},{x1:.6f})&format=image/tiff"
            paths.append(
                fetch(path.with_name(f"mdt{resolution}-{len(paths)}.tif"), url)
            )
    with ExitStack() as stack:
        datasets = [stack.enter_context(rasterio.open(part)) for part in paths]
        tmp = path.with_suffix(".partial")
        merge(datasets, dst_path=tmp, dst_kwds={"driver": "GTiff"})
        tmp.replace(path)


def download(folder, key, coords, fr):
    def get(ext, url):
        return fetch(folder / f"{key}.{ext}", url)

    route = ";".join(f"{x},{y}" for x, y in coords)
    info = json.loads(
        get(
            "route",
            "https://router.project-osrm.org/route/v1/driving/"
            + route
            + "?overview=full&geometries=geojson&steps=true",
        ).read_text()
    )
    check(
        all(p["distance"] < 350 for p in info["waypoints"]),
        "Algún punto queda a más de 350 m de la carretera. Ajusta las coordenadas.",
    )
    road = info["routes"][0]
    check(500 <= road["distance"] <= 60000, "Se admiten trazados de 0,5 a 60 km.")
    line = np.array(road["geometry"]["coordinates"])
    w, s = np.floor((line.min(0) - 0.008) * 1000) / 1000
    e, t = np.ceil((line.max(0) + 0.008) * 1000) / 1000
    check(
        max(e - w, t - s) < 0.36, "El área es demasiado extensa. Divide el recorrido."
    )
    print("Trazado", round(road["distance"] / 1000, 2), "km", line[0], line[-1])
    for leg in road["legs"]:
        for step in leg["steps"]:
            if step["distance"] > 0:
                print(
                    f"  {step.get('ref', '')} {step['name'] or 'Sin nombre'} · {step['distance']:.0f} m"
                )
    print("Descargando relieve, ortofoto y vegetación…")
    if fr:
        for ext, layer in [
            ("dem", "ELEVATION.ELEVATIONGRIDCOVERAGE.HIGHRES"),
            ("trees", "IGNF_LIDAR-HD_MNH_ELEVATION.ELEVATIONGRIDCOVERAGE.LAMB93"),
            ("jpg", "ORTHOIMAGERY.ORTHOPHOTOS"),
        ]:
            fmt = "jpeg" if ext == "jpg" else "x-bil%3Bbits%3D32"
            get(
                ext,
                f"https://data.geopf.fr/wms-r/wms?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS={layer}&STYLES=&CRS=EPSG:4326&BBOX={s},{w},{t},{e}&WIDTH=3072&HEIGHT=2048&FORMAT=image/{fmt}",
            )
        for layer in ["troncon_de_route", "batiment"]:
            get(
                layer,
                f"https://data.geopf.fr/wfs/ows?SERVICE=WFS&VERSION=2.0.0&REQUEST=GetFeature&TYPENAMES=BDTOPO_V3:{layer}&SRSNAME=EPSG:4326&BBOX={w},{s},{e},{t},EPSG:4326&OUTPUTFORMAT=application/json&COUNT=5000",
            )
        for lat in range(int(s - 0.12), int(t + 0.12) + 1):
            for lon in range(int(np.floor(w - 0.12)), int(np.floor(e + 0.12)) + 1):
                tile = f"Copernicus_DSM_COG_10_N{lat:02}_00_{'W' if lon < 0 else 'E'}{abs(lon):03}_00_DEM"
                fetch(
                    folder / f"{lat}_{lon}.tif",
                    f"https://copernicus-dem-30m.s3.amazonaws.com/{tile}/{tile}.tif",
                )
    else:
        relief(folder / f"{key}.tif", (w, s, e, t), 5)
        relief(folder / f"{key}.hill", (w - 0.12, s - 0.12, e + 0.12, t + 0.12), 25)
        get(
            "jpg",
            f"https://www.ign.es/wms-inspire/pnoa-ma?SERVICE=WMS&VERSION=1.1.1&REQUEST=GetMap&LAYERS=OI.OrthoimageCoverage&STYLES=&SRS=EPSG:4326&BBOX={w},{s},{e},{t}&WIDTH=3072&HEIGHT=3072&FORMAT=image/jpeg",
        )
        x, y = line.T
        tiles = (
            np.array(
                [(x + 180) / 360, (1 - np.arcsinh(np.tan(np.deg2rad(y))) / np.pi) / 2]
            ).T
            * 65536
        )

        def tile(pair):
            x, y = pair
            fetch(
                folder / f"tile{x}-{y}.png",
                f"https://wmts-mapa-lidar.idee.es/lidar?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=EL.GridCoverageDSM&STYLE=default&TILEMATRIXSET=GoogleMapsCompatible&TILEMATRIX=16&TILEROW={y}&TILECOL={x}&FORMAT=image/png",
            )

        with ThreadPoolExecutor(3) as pool:
            list(
                pool.map(
                    tile,
                    {
                        tuple(i)
                        for p in tiles
                        for i in np.floor(
                            p
                            + np.array(
                                [
                                    [0.12, 0.12],
                                    [-0.12, 0.12],
                                    [0.12, -0.12],
                                    [-0.12, -0.12],
                                ]
                            )
                        ).astype(int)
                    },
                )
            )
    print("Descargando elementos de OpenStreetMap…")
    for i, chunk in enumerate(
        np.array_split(line, min(len(line), int(road["distance"] / 2200) + 1))
    ):
        box = ",".join(
            map(str, np.r_[chunk.min(0) - 0.002, chunk.max(0) + 0.002].round(5))
        )
        get(f"map{i}", "https://api.openstreetmap.org/api/0.6/map.json?bbox=" + box)
    return w, s, e, t


def write_json(path, obj):
    tmp = path.with_suffix(".tmp")
    tmp.write_text(
        json.dumps(obj, indent=2, ensure_ascii=False, allow_nan=False) + "\n",
        encoding="utf-8",
    )
    tmp.replace(path)


def catalog():
    return json.loads(CATALOG.read_text(encoding="utf-8"))


def files(key):
    return [
        key + ".json",
        key + "-scene.json",
        *[
            f"assets/{key}-{suffix}"
            for suffix in (
                "relief.bin",
                "light.webp",
                "cover.webp",
                "horizon.jpg",
                "ortho.jpg",
                "preview.jpg",
            )
        ],
    ]


def stats(folder, key):
    points = np.array(json.loads((folder / f"{key}.json").read_text()))
    scene = json.loads((folder / f"{key}-scene.json").read_text())
    check(
        points.shape == (len(scene["rows"]), 4)
        and len(points) > 1
        and np.isfinite(points).all(),
        "Perfil incompleto",
    )
    check(all(len(row) == 13 for row in scene["rows"]), "Escena incompleta")
    nx, ny = scene["grid"][4:6]
    mesh, ridge, table = paisaje.unpack(
        (folder / f"assets/{key}-relief.bin").read_bytes(),
        (ny, nx),
        (400, 360),
        (22, 2 * len(points) - 1),
    )
    for name, heights in (("valle", mesh / 10), ("horizonte", ridge)):
        check(
            heights.min() >= -500 and heights.max() < 6000, f"Relieve incompleto: {name}"
        )
    check(table[20:].min() > 0, "Márgenes incompletos")
    for suffix in ("light.webp", "cover.webp", "horizon.jpg"):
        Image.open(folder / f"assets/{key}-{suffix}").verify()
    Image.open(folder / f"assets/{key}-ortho.jpg").verify()
    z = points[:, 2]
    distance = (len(z) - 1) / 200
    check(z[-1] > z[0], "El final no supera la salida. Comprueba el sentido.")
    check(
        abs(points[:, 3]).max() < 31, "Pendiente anómala. Revisa el trazado o el MDT."
    )
    return {
        "distance_km": distance,
        "elevation_gain_m": int(np.floor(np.maximum(0, np.diff(z)).sum() + 0.5)),
        "end_altitude_m": z[-1],
        "avg_grade_percent": round(float(z[-1] - z[0]) / (10 * distance), 2),
        "max_grade_percent": points[:, 3].max(),
    }


def preview(folder, entry, interactive=False, at=0.75):
    key = entry["id"]

    def handle(route):
        path = urlparse(route.request.url).path
        if path == "/static/lab/catalog.json":
            return route.fulfill(json=[entry])
        if path.startswith("/static/lab/"):
            candidate = (folder / path.removeprefix("/static/lab/")).resolve()
            if candidate.is_relative_to(folder) and candidate.is_file():
                return route.fulfill(path=candidate)
        local = (ROOT / path.lstrip("/")).resolve()
        if local.is_relative_to(ROOT / "static") and local.is_file():
            return route.fulfill(path=local)
        route.abort()

    with sync_playwright() as pw:
        browser = pw.chromium.launch(
            channel="chrome",
            headless=not interactive,
            args=["--enable-unsafe-swiftshader"],
        )
        page = browser.new_page(
            viewport={"width": 1100, "height": 920}, device_scale_factor=1.5
        )
        page.route("https://climber.test/**", handle)
        page.goto("https://climber.test/static/puerto.html?id=" + key)
        page.wait_for_selector("#sky:not(.preparing) canvas")
        if interactive:
            print("Cierra la ventana para terminar la revisión.")
            page.wait_for_event("close", timeout=0)
        else:
            page.add_style_tag(
                content="#stage{width:744px!important;height:324px!important;border-radius:0!important}"
                "#stage:after,#stage>:not(#sky){display:none!important}"
            )
            m = round(entry["stats"]["distance_km"] * 200 * at) * 5
            page.eval_on_selector(
                "#seek", '(e,m)=>{e.value=m;e.dispatchEvent(new Event("input"))}', m
            )
            page.wait_for_function(
                'm=>document.querySelector("#distance").textContent.startsWith((m/1000).toFixed(2))',
                arg=m,
            )
            page.wait_for_timeout(500)
            check(not page.inner_text("#fallback"), "No se pudo dibujar la escena")
            page.locator("#sky canvas").screenshot(
                path=folder / f"assets/{key}-preview.jpg", quality=84
            )
        browser.close()


def generate(args):
    check(args.start.strip() and args.end.strip(), "Introduce la salida y la cima")
    name = args.name.strip()
    start = args.label or args.start
    check(
        all(
            v.strip() and len(v) <= 100 and not re.search(r'[<>&"\x00-\x1f]', v)
            for v in (name, start)
        ),
        "Revisa el nombre del puerto y la salida",
    )
    slug = (
        unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode().lower()
    )
    key = args.id or re.sub("[^a-z0-9]+", "-", slug).strip("-")
    check(re.fullmatch("[a-z][a-z0-9-]{0,62}", key), "Identificador no válido")
    check(
        key not in {c["id"] for c in catalog()} and not (LAB / f"{key}.json").exists(),
        "Ya existe ese puerto. Usa --id para otra vertiente.",
    )
    job = WORK / key
    coords = [locate(loc, args.country) for loc in [args.start, *args.via, args.end]]
    config = {"coords": coords, "country": args.country, "name": name, "start": start}
    spec = job / "request.json"
    if spec.exists():
        check(
            json.loads(spec.read_text()) == json.loads(json.dumps(config)),
            "Borrador distinto. Emplea otro --id.",
        )
    inputs = job / "inputs"
    inputs.mkdir(parents=True, exist_ok=True)
    write_json(spec, config)
    fr = args.country == "fr"
    bounds = download(inputs, key, coords, fr)
    folder = job / "draft"
    (folder / "assets").mkdir(parents=True, exist_ok=True)
    (job / "entry.json").unlink(missing_ok=True)
    terrain.cols = inputs
    terrain.lab = folder
    terrain.boxes[key] = bounds
    terrain.scenery(key, args.country)
    landscape(key, folder)
    entry = {
        "id": key,
        "name": name,
        "from": start,
        "fr": fr,
        "stats": stats(folder, key),
    }
    stats_out = entry["stats"]
    print(
        f"{name} desde {start} · {stats_out['distance_km']:.3f} km · "
        f"+{stats_out['elevation_gain_m']} m · {stats_out['avg_grade_percent']:.2f} % de media"
    )
    if stats_out["max_grade_percent"] > 16:
        print(
            "Revisa las rampas superiores al 16 % y los accesos urbanos antes de aprobar."
        )
    preview(folder, entry)
    write_json(job / "entry.json", entry)
    print("Portada:", folder / f"assets/{key}-preview.jpg")
    print("Revisar con: uv run scripts/puertos.py revisar", key)
    return key


def raster(path):
    """French WMS responses are bare float32 rasters of known size."""
    raw = np.fromfile(path, "<f4")
    return raw.reshape(4096, 2048) if path.name in ("dem", "trees") else raw.reshape(2048, 3072)


def copernicus(*paths):
    sources = [paisaje.Dem.tif(p) for p in paths]

    def sample(xy):
        out = np.zeros(len(xy))
        for dem in sources:
            west, north, width, height = dem.box
            x, y = xy.T
            inside = (x >= west) & (x <= west + width) & (y <= north) & (y >= north - height)
            out[inside] = dem(xy[inside])
        return out

    return sample


def landscape(key, folder=LAB):
    """Second stage: relief, land cover and horizon. Reuses the original downloads."""
    spec = WORK / key / "request.json"
    if spec.exists():
        fr = json.loads(spec.read_text())["country"] == "fr"
    else:
        fr = next(c.get("fr", False) for c in catalog() if c["id"] == key)
    old = WORK / "_fuentes"
    box = {"angliru": [-5.96, 43.26, 0.08, 0.05], "portalet": [-0.46, 43, 0.1, 0.21]}.get(key)
    if box:
        file = folder / f"{key}-scene.json"
        scene = json.loads(file.read_text())
        scene.setdefault("grid", box)
        file.write_text(json.dumps(scene, separators=(",", ":")) + "\n")
    else:
        box = json.loads((folder / f"{key}-scene.json").read_text())["grid"][:4]
    inputs = WORK / key / "inputs" if spec.exists() else old / "cols"
    ortho = None
    if key == "angliru":
        dem, far = (paisaje.Dem.tif(old / f) for f in ("ang.tif", "hill.tif"))
        canopy, ortho = None, folder / "assets/angliru-pnoa.jpg"
    elif fr:
        portalet = key == "portalet"
        dem = paisaje.Dem(paisaje.gaussian_filter(raster(old / "ports/dem" if portalet else inputs / f"{key}.dem"), 1.2), *box)
        canopy = raster(old / "ports/trees" if portalet else inputs / f"{key}.trees")
        tiles = sorted(inputs.glob("*_*.tif")) if spec.exists() else sorted((old / "ports").glob("4?.tif"))
        far = copernicus(*tiles)
    else:
        parts = [inputs / f"{key}.tif"]
        if not parts[0].exists():
            parts = [inputs / "40.715,40.81.tif", inputs / "40.62,40.715.tif"]
        dem, far = paisaje.Dem.tif(*parts), paisaje.Dem.tif(inputs / f"{key}.hill")
        canopy = None
    return paisaje.build(folder, key, dem, far, canopy, fetch, WORK / key / "paisaje", ortho)


def process(action, key):
    check(re.fullmatch("[a-z][a-z0-9-]{0,62}", key), "Identificador no válido")
    job = WORK / key
    folder = job / "draft"
    entry = json.loads((job / "entry.json").read_text(encoding="utf-8"))
    check(
        entry["id"] == key and entry["stats"] == stats(folder, key),
        "Borrador incoherente",
    )
    check(action in ("revisar", "aprobar"), "Acción desconocida")
    if action == "revisar":
        return preview(folder, entry, True)
    items = catalog()
    check(key not in {c["id"] for c in items}, "Ya figura en el catálogo")
    paths = files(key)
    Image.open(folder / paths[-1]).verify()
    check(
        all(not (LAB / f).exists() for f in paths),
        "Ya existen archivos con ese identificador",
    )
    created = []
    try:
        for f in paths:
            with (LAB / f).open("xb") as target, (folder / f).open("rb") as source:
                created.append(LAB / f)
                shutil.copyfileobj(source, target)
        write_json(CATALOG, [*items, entry])
    except Exception:
        for path in created:
            path.unlink()
        raise
    print(
        "Añadido al catálogo local. Revisa los cambios en static/lab antes de desplegar."
    )


def main():
    parser = argparse.ArgumentParser(description="Generador de puertos 3D de Climber")
    commands = parser.add_subparsers(dest="command", required=True)
    gen = commands.add_parser("generar", help="Preparar un borrador local")
    gen.add_argument("name", help="Nombre para el catálogo")
    gen.add_argument("start", help="Salida, nombre o longitud,latitud")
    gen.add_argument("end", help="Cima, nombre o longitud,latitud")
    gen.add_argument("--pais", dest="country", choices=COUNTRIES, default="es")
    gen.add_argument(
        "--via", action="append", default=[], help="Punto intermedio, repetible"
    )
    gen.add_argument("--desde", dest="label", help="Nombre visible de la salida")
    gen.add_argument("--id", help="Identificador único para esta vertiente")
    for cmd in ["revisar", "aprobar"]:
        commands.add_parser(cmd).add_argument("id")
    redo = commands.add_parser(
        "paisaje", help="Regenerar el paisaje de puertos del catálogo"
    )
    redo.add_argument("ids", nargs="+")
    if len(sys.argv) == 1:
        name = input("Nombre del puerto: ").strip()
        start = input("Salida (localidad o longitud,latitud): ").strip()
        end = input("Cima (nombre o longitud,latitud): ").strip()
        country = input("País (es/fr) [es]: ").strip().lower() or "es"
        options = ["generar", "--pais", country]
        if "," in start:
            options.extend(
                ["--desde", input("Nombre visible de la salida: ").strip() or start]
            )
        args = parser.parse_args([*options, "--", name, start, end])
        key = generate(args)
        process("revisar", key)
        if (
            input("¿Añadir al catálogo local? Escribe aprobar para confirmar: ").strip()
            == "aprobar"
        ):
            process("aprobar", key)
        return
    args = parser.parse_args()
    if args.command == "generar":
        generate(args)
    elif args.command == "paisaje":
        known = {c["id"] for c in catalog()}
        for key in args.ids:
            check(key in known, f"No figura en el catálogo: {key}")
            landscape(key)
    else:
        process(args.command, args.id)


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, requests.RequestException, BrowserError) as exc:
        sys.exit(f"Error: {exc}")
