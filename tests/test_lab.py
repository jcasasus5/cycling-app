from fastapi.testclient import TestClient

from app.main import app


def test_public_angliru_lab():
    client = TestClient(app)
    for asset in ("index.html", "lab.css", "lab.js", "scene.js",
                  "three/three.module.min.js", "three/three.core.min.js"):
        assert client.get("/static/lab/" + asset).status_code == 200
    points = client.get("/static/lab/angliru.json").json()
    assert 12000 <= (len(points) - 1) * 5 <= 13000
    assert 320 < points[0][2] < 370
    assert 1540 < points[-1][2] < 1590
    assert 20 < max(p[3] for p in points) < 26
    for lon, lat, altitude, grade in points:
        assert -5.96 < lon < -5.88 and 43.21 < lat < 43.26
        assert 300 < altitude < 1600 and -15 < grade < 26


def test_lab_comparison_assets_and_video_timing():
    client = TestClient(app)
    base = "/static/lab/"
    for name in ("alpine.js", "rider.js", "assets/sky.jpg",
                 "assets/aerial_asphalt_01.jpg", "assets/aerial_grass_rock.jpg"):
        assert client.get(base + name).status_code == 200
    assert len(client.get(base + "assets/terrain.bin").content) == 888 * 555 * 2
    points = client.get(base + "valdrome.json").json()
    assert len(points) == 54
    assert points[0][4] == 0
    assert 89 < points[-1][4] <= 90
    assert all(a[4] < b[4] for a, b in zip(points, points[1:]))
    chunk = client.get(base + "assets/valdrome.mp4", headers={"Range": "bytes=0-31"})
    assert chunk.status_code == 206
    assert chunk.content[4:8] == b"ftyp"
