from fastapi.testclient import TestClient

from app.main import app


def test_public_3d_demo():
    client = TestClient(app)
    for asset in ("climbs.js",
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


def test_3d_assets():
    client = TestClient(app)
    base = "/static/lab/"
    for name in ("alpine.js", "rider.js", "assets/sky.jpg",
                 "assets/aerial_asphalt_01.jpg", "assets/aerial_grass_rock.jpg"):
        assert client.get(base + name).status_code == 200
    assert len(client.get(base + "assets/terrain.bin").content) == 888 * 555 * 2


def test_demo_replaces_lab_and_video():
    client = TestClient(app)
    for asset in ("puerto.html", "puerto.css", "puerto.js"):
        assert client.get("/static/" + asset).status_code == 200
    for path in ("/static/lab/index.html", "/api/lab/grimone.mp4", "/static/lab/assets/valdrome.mp4"):
        assert client.get(path).status_code == 404


def test_angliru_mountain_assets():
    client = TestClient(app)
    base = "/static/lab/assets/"
    assert len(client.get(base + "ridges.bin").content) == 185 * 296 * 2
    for name in ("angliru-pnoa.jpg", "rock_face_03.jpg"):
        response = client.get(base + name)
        assert response.headers["content-type"] == "image/jpeg"
        assert response.content.startswith(b"\xff\xd8")


def test_portalet_and_mapped_scenery():
    client = TestClient(app)
    base = "/static/lab/"
    points = client.get(base + "portalet.json").json()
    assert len(points) == 5925
    assert 518 < points[0][2] < 526 and 1790 < points[-1][2] < 1797
    assert 1290 < sum(max(0, b[2]-a[2]) for a, b in zip(points, points[1:])) < 1320
    assert all(-.46 < x < -.36 and 42.79 < y < 43 and -7 < grade < 12
               for x, y, _, grade in points)
    assert len(client.get(base + "assets/portalet-terrain.bin").content) == 512*1024*2
    assert len(client.get(base + "assets/portalet-ridges.bin").content) == 360*400*2
    for route, count in (("angliru", 2457), ("portalet", len(points))):
        scene = client.get(base + route + "-scene.json").json()
        rows = scene["rows"]
        assert len(rows) == count and scene["buildings"]
        assert all(len(row) == 13 and 350 <= row[0] <= 700 for row in rows)
        if route == "portalet":
            assert rows[405][1] == -1 and rows[4872][1] == -2
            assert scene["water"] and [13965, "Gabas"] in scene["signs"]


def test_personal_3d_routes():
    import subprocess
    from pathlib import Path

    subprocess.run(["node", "--input-type=module", "-e", """
      import assert from 'node:assert/strict';
      import {readFileSync} from 'node:fs';
      import {averageGrade,climbs,climbFor,climbProfile,ridingSegment} from './climbs.js';
      global.fetch = async url => ({ok:true,json:async()=>JSON.parse(readFileSync(url.split('/').pop()))});
      const summits = {angliru:1555,portalet:1793,navafria:1771,morcuera:1773,navacerrada:1856,aubisque:1708,blanque:1037};
      assert.equal(new Set(climbs.map(c=>c.id)).size,climbs.length);
      for(const id in summits) assert.ok(climbs.some(c=>c.id===id));
      for(const c of climbs){
        const profile=await climbProfile(c);
        const {points}=profile;
        const scene=JSON.parse(readFileSync(c.id+'-scene.json'));
        assert.equal(points.length,scene.rows.length);
        if(scene.grid) assert.equal(readFileSync('assets/'+c.id+'-terrain.bin').length,2*scene.grid[4]*scene.grid[5]);
        if(scene.grid) assert.equal(readFileSync('assets/'+c.id+'-ridges.bin').length,360*400*2);
        for(const suffix of [c.id==='angliru'?'pnoa':'ortho','preview'])assert.equal(readFileSync('assets/'+c.id+'-'+suffix+'.jpg')[0],255);
        assert.equal(climbFor({name:c.name,is_owner:true}),undefined);
        assert.equal(climbFor({original_image_path:'/static/lab/assets/'+c.id+'-preview.jpg'}),c);
        assert.equal(c.stats.distance_km,(points.length-1)/200);
        const mean=(points.at(-1)[2]-points[0][2])/(10*c.stats.distance_km);
        assert.equal(averageGrade(c),mean.toFixed(2).replace('.',',')+' %');
        assert.equal(c.stats.elevation_gain_m, Math.round(points.slice(1).reduce((sum,p,i)=>sum+Math.max(0,p[2]-points[i][2]),0)));
        if(c.id in summits) assert.ok(Math.abs(points.at(-1)[2]-summits[c.id])<3);
        assert.ok(!('segments' in profile));
        assert.equal(ridingSegment({reconstruction:profile},1).grade_percent,points[200][3]);
        assert.ok(points.every(p=>Math.abs(p[3])<(c.id in summits && c.id!=="angliru"?17:31)));
      }
      for(const name of ['Morcuera desde Rascafría','Navacerrada desde La Granja','Marie Blanque desde Bielle','Otro puerto']){
        assert.equal(climbFor({name,is_owner:true}),undefined);
      }
    """], cwd=Path(__file__).resolve().parents[1] / "static/lab", check=True)


def test_camera_preserves_grade_and_rider_framing():
    import subprocess
    from pathlib import Path

    subprocess.run(["node", "--input-type=module", "-e", """
      import assert from 'node:assert/strict';
      import * as T from './three/three.module.min.js';
      import {followRoad} from './alpine.js';
      for (const aspect of [0.85, 2.2]) {
        const camera = new T.PerspectiveCamera(47, aspect, 0.08, 18000);
        const roadHeight = slope => {
          const direction = new T.Vector3(0, slope, -1);
          followRoad(camera, new T.Vector3(), direction, slope);
          camera.updateMatrixWorld();
          const rear = direction.clone().multiplyScalar(-0.5).project(camera);
          assert.ok(Math.abs(rear.x) < 1e-6 && rear.y > -0.73);
          return direction.multiplyScalar(20).project(camera).y;
        };
        const flat = roadHeight(0);
        assert.ok(roadHeight(-0.07) < flat - 0.08);
        assert.ok(roadHeight(0.07) > flat + 0.08);
        assert.ok(roadHeight(0.228) < 0.9);
      }
    """], cwd=Path(__file__).resolve().parents[1] / "static/lab", check=True)


def test_climb_catalog_matches_public_profiles():
    from app.climbs import CATALOG, COVERS

    client = TestClient(app)
    entries = client.get("/static/lab/catalog.json").json()
    assert len(entries) == len(CATALOG)
    for entry in entries:
        key = entry["id"]
        assert CATALOG[key] == f"{entry['name']} desde {entry['from']}"
        assert client.get(COVERS[key]).status_code == 200
        points = client.get(f"/static/lab/{key}.json").json()
        assert entry["stats"]["end_altitude_m"] == points[-1][2]
        assert entry["stats"]["max_grade_percent"] == max(p[3] for p in points)


def test_portalet_stop_tracks_marker_and_hides_overlaps():
    import subprocess
    from pathlib import Path

    subprocess.run(["node", "--input-type=module", "-e", """
      import assert from 'node:assert/strict';
      import {alignClimbStops, climbs, drawClimbProfile} from './climbs.js';
      const climb = climbs.find(c => c.id === 'portalet');
      const end = climb.stats.distance_km * 1000;
      let resize, width = 300;
      global.ResizeObserver = class {
        constructor(fn) { resize = fn; }
        observe() {}
      };
      const buttons = climb.stops.map(([m, label]) => ({
        dataset: {preview: String(m)}, style: {}, textContent: label,
        getBoundingClientRect() {
          const center = parseFloat(this.style.left) * width / 100;
          return {left: center - 25, right: center + 25};
        }
      }));
      alignClimbStops({
        querySelectorAll: () => buttons,
        parentElement: {getBoundingClientRect: () => ({left: -30, right: width + 30})}
      }, end);
      const gabas = buttons.find(b => b.textContent === 'Gabas');
      const fabreges = buttons.find(b => b.textContent === 'Fabrèges');
      assert.equal(gabas.style.visibility, 'visible');
      assert.equal(fabreges.style.visibility, 'hidden');
      for (width of [300, 900]) {
        resize();
        let marker;
        const ctx = {fillRect(x,y,w,h) {marker = (x + w / 2) / 2;}};
        drawClimbProfile({clientWidth: width, clientHeight: 100, getContext: () => ctx},
          Array(end / 5 + 1).fill([0,0,500,0]), 13930);
        assert.ok(Math.abs(marker - (gabas.getBoundingClientRect().left + 25)) < 0.01);
      }
      assert.equal(fabreges.style.visibility, 'visible');
    """], cwd=Path(__file__).resolve().parents[1] / "static/lab", check=True)
