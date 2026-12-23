"""Build the assets shared by every 3D climb from CC0 sources: trees, ground layers and skies.

uv run scripts/materiales.py [arboles|suelo|cielos ...]   Results go to static/lab.
Downloads stay in data/puertos/_materiales, outside Git.
"""

# /// script
# requires-python = ">=3.12,<3.14"
# dependencies = ["numpy", "scipy", "pillow", "requests", "playwright"]
# ///
import argparse
import json
import mimetypes
import shutil
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Thread
from urllib.parse import urlparse

import numpy as np
import requests
from PIL import Image
from playwright.sync_api import sync_playwright
from scipy.ndimage import gaussian_filter

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / "data/puertos/_materiales"
HEADERS = {"User-Agent": "Mozilla/5.0"}
THREE = "https://cdn.jsdelivr.net/npm/three@0.180.0/examples/jsm/"
Image.MAX_IMAGE_PIXELS = None

NEAR = dict(clusters=21, cols=8, rows=8, cw=256, ch=256)
FAR = dict(views=8, cols=8, rows=1, cw=256, ch=512)
SPECIES = {
    "pine": dict(model="pine_tree_01", node="pine_tree_01_a", leaf="twig", trunk="trunk", gain=1.7),
    "fir": dict(model="fir_tree_01", node="fir_tree_01_a", leaf="twig", trunk="trunk", flat=1.8, gain=1.15),
    "leaf": dict(model="jacaranda_tree", leaf="leaves", trunk="trunk", flat=1.1, gain=1.2),
    "oak": dict(model="island_tree_01", leaf="leaves", trunk="island_tree_01$", flat=1.1, gain=1.2),
}
SHRUBS = {
    "bush_a": dict(model="searsia_lucida", node="searsia_lucida_a", leaf=".", trunk="XX", gain=1.1),
    "bush_b": dict(model="searsia_lucida", node="searsia_lucida_d", leaf=".", trunk="XX", gain=1.1),
}
# Detail contrast, saturation and low frequencies kept from each photograph.
# The order is the one of LAYER in static/lab/engine/ground.js.
GROUND = [
    ("leafy_grass", 0.27, 0.8, 0.15),
    ("withered_grass", 0.24, 0.8, 0.15),
    ("forest_ground_04", 0.27, 0.8, 0.15),
    ("marble_cliff_03", 0.3, 0.35, 0.45),
    ("rocky_trail", 0.25, 0.5, 0.15),
    ("asphalt_04", 0.13, 0.3, 0.35),
]
# Width and correction of the azimuth of the sun, which goes in the middle column.
SKIES = {
    "morning": ("kloofendal_48d_partly_cloudy_puresky", 6144, 0),
    "evening": ("kloppenheim_06_puresky", 6144, 12.2),
    "mist": ("mud_road_puresky", 3072, 0),
}


def fetch(url, path, size=None):
    if not path.exists() or (size and path.stat().st_size != size):
        path.parent.mkdir(parents=True, exist_ok=True)
        response = requests.get(url, headers=HEADERS, timeout=180)
        response.raise_for_status()
        path.write_bytes(response.content)
    return path


def haven(asset):
    return json.loads(fetch(f"https://api.polyhaven.com/files/{asset}", CACHE / f"api/{asset}.json").read_text())


def model(asset):
    main = haven(asset)["gltf"]["1k"]["gltf"]
    folder = CACHE / "models" / asset
    jobs = [(main["url"], folder / f"{asset}.gltf", main["size"])]
    for name, item in main["include"].items():
        path = (folder / name).resolve()
        assert path.is_relative_to(folder)
        jobs.append((item["url"], path, item["size"]))
    with ThreadPoolExecutor(6) as pool:
        list(pool.map(lambda job: fetch(*job), jobs))


def bake(page, address, results, name, job):
    """Render one atlas in Chrome. Returns the picture and its geometry."""
    page.goto(address)
    page.wait_for_function("()=>!!window.bake")
    info = json.loads(page.evaluate("j=>bake(j)", dict(job, name=name)))
    pixels = np.frombuffer(results.pop(name), "u1").reshape(info["h"], info["w"], 4)
    return Image.fromarray(pixels.copy()), info


def shrink(image, size):
    # Channel by channel, to keep the colour of transparent pixels.
    return Image.merge("RGBA", [c.resize(size, Image.BOX) for c in image.split()])


def foliage(a):
    mask = (a[..., 3] > 127) & (a[..., 1] > a[..., 2] * 1.12)
    return a[mask][:, :3].mean(0)


def trees(out):
    for asset in {j["model"] for j in [*SPECIES.values(), *SHRUBS.values()]}:
        model(asset)
    for name in ("loaders/GLTFLoader.js", "utils/BufferGeometryUtils.js"):
        fetch(THREE + name, CACHE / "addons" / name)
    results, meta = {}, {}

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            path = urlparse(self.path).path
            base = ROOT if path.startswith("/static/") else CACHE if path.startswith(("/models/", "/addons/")) else ROOT / "scripts"
            file = (base / path.lstrip("/")).resolve()
            if not file.is_relative_to(base) or not file.is_file():
                return self.send_error(404)
            self.send_response(200)
            self.send_header("Content-Type", mimetypes.guess_type(file.name)[0] or "application/octet-stream")
            self.send_header("Content-Length", str(file.stat().st_size))
            self.end_headers()
            with file.open("rb") as source:
                shutil.copyfileobj(source, self.wfile, 1 << 20)

        def do_POST(self):
            results[Path(self.path).stem] = self.rfile.read(int(self.headers["Content-Length"]))
            self.send_response(204)
            self.end_headers()

        def log_message(self, *args):
            pass

    # A real server: the models are too large for the interception of Playwright.
    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    Thread(target=server.serve_forever, daemon=True).start()
    address = f"http://127.0.0.1:{server.server_port}/materiales.html"

    distant = Image.new("RGBA", (2048, 2048))
    bushes = Image.new("RGBA", (2048, 512))
    with sync_playwright() as pw:
        browser = pw.chromium.launch(channel="chrome", args=["--js-flags=--max-old-space-size=16000"])

        def run(name, job):
            page = browser.new_page()
            try:
                return bake(page, address, results, name, job)
            finally:
                page.close()

        rounded = lambda values: [round(v, 3) for v in values]
        for row, (name, job) in enumerate(SPECIES.items()):
            near, cards = run(name, dict(job, **NEAR))
            far, view = run(name, dict(job, **FAR))
            near = shrink(near, (1536, 1536))
            near.save(out / f"flora/{name}.webp", quality=74, alpha_quality=75, method=6, exact=True)
            # Same average tone in both, so that trees do not change colour with distance.
            a = np.asarray(far, float).copy()
            gain = foliage(np.asarray(near, float)) / foliage(a)
            a[..., :3] = np.clip(a[..., :3] * gain.mean(), 0, 255)
            distant.paste(Image.fromarray(a.astype("u1")), (0, 512 * row))
            meta[name] = dict(
                height=round(view["height"] - 0.15, 2),
                half=round(view["half"], 3),
                cards=[rounded(c["c"] + c["a"] + c["b"]) + [round(v, 5) for v in c["uv"]] for c in cards["cards"]],
                trunk=[rounded([t["x"], t["y"], t["z"], t["r"]]) + t["c"] for t in cards["trunk"]],
            )
            print("árbol", name, flush=True)
        meta["bush"] = []
        for i, (name, job) in enumerate(SHRUBS.items()):
            far, view = run(name, dict(job, **FAR))
            bushes.paste(far.crop((0, 0, 1024, 512)), (1024 * i, 0))
            meta["bush"].append(dict(height=round(view["height"] - 0.15, 2), half=round(view["half"], 3)))
        browser.close()
    server.shutdown()
    distant.save(out / "flora/trees-far.webp", quality=82, alpha_quality=85, method=6, exact=True)
    bushes.save(out / "flora/bush-far.webp", quality=78, alpha_quality=80, method=6, exact=True)
    (out / "flora/flora.json").write_text(json.dumps(meta, separators=(",", ":")) + "\n")


def ground(out, n=1024):
    """Detail of each surface around middle grey, without its own large stains."""
    layers = np.zeros((n * len(GROUND), n, 3))
    for i, (name, contrast, saturation, keep) in enumerate(GROUND):
        url = haven(name)["Diffuse"]["1k"]["jpg"]["url"]
        a = np.asarray(Image.open(fetch(url, CACHE / f"textures/{name}.jpg")).convert("RGB").resize((n, n)), float) / 255
        low = np.stack([gaussian_filter(a[..., c], 110, mode="wrap") for c in range(3)], -1)
        d = a / np.maximum(low * (1 - keep) + a.mean((0, 1)) * keep, 0.03)
        grey = d.mean(-1, keepdims=True)
        d = grey + (d - grey) * saturation
        d = 1 + (d - d.mean()) * contrast / grey.std()
        layers[i * n : (i + 1) * n] = np.clip(d * 0.5, 0, 1)
    Image.fromarray((layers * 255).astype("u1")).save(out / "assets/ground.webp", quality=72, method=6)
    print("suelo")


def skies(out):
    """Strip from -2 to 46 degrees of elevation, with the sun in the middle column."""
    for mood, (asset, width, turn) in SKIES.items():
        source = fetch(haven(asset)["tonemapped"]["url"], CACHE / f"skies/{asset}.jpg")
        image = Image.open(source).convert("RGB").resize((width, width // 2), Image.LANCZOS)
        glow = gaussian_filter(np.asarray(image.resize((720, 360), Image.BOX), float).mean(-1), 4, mode=("nearest", "wrap"))
        column = np.unravel_index(glow[:182].argmax(), (182, 720))[1]
        a = np.roll(np.asarray(image), round((180 - (column + 0.5) / 2 - turn) / 360 * width), 1)
        strip = a[int(44 / 180 * width / 2) : int(92 / 180 * width / 2)]
        Image.fromarray(strip).save(out / f"assets/sky-{mood}.jpg", quality=84, optimize=True, progressive=True)
        print("cielo", mood)


STAGES = {"arboles": trees, "suelo": ground, "cielos": skies}

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Materiales comunes de los puertos 3D")
    parser.add_argument("stages", nargs="*", choices=[*STAGES, []], metavar="etapa", help=", ".join(STAGES))
    parser.add_argument("--salida", type=Path, default=ROOT / "static/lab")
    args = parser.parse_args()
    for folder in ("flora", "assets"):
        (args.salida / folder).mkdir(parents=True, exist_ok=True)
    for stage in args.stages or STAGES:
        STAGES[stage](args.salida)
