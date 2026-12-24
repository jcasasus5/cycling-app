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
    for name in ("alpine.js", "rider.js", "body.js", "stance.js", "assets/cyclist.bin", "assets/ground.webp", "assets/sky-morning.jpg",
                 "assets/sky-evening.jpg", "assets/sky-mist.jpg", "flora/flora.json",
                 "flora/trees-far.webp", "flora/bush-far.webp",
                 *[f"engine/{m}.js" for m in ("build", "flora", "grass", "ground", "land",
                                              "light", "quality", "stream", "town")],
                 *[f"flora/{k}.webp" for k in ("pine", "fir", "leaf", "oak")]):
        assert client.get(base + name).status_code == 200


def test_demo_replaces_lab_and_video():
    client = TestClient(app)
    for asset in ("puerto.html", "puerto.css", "puerto.js"):
        assert client.get("/static/" + asset).status_code == 200
    for path in ("/static/lab/index.html", "/api/lab/grimone.mp4", "/static/lab/assets/valdrome.mp4"):
        assert client.get(path).status_code == 404


def test_landscape_files():
    client = TestClient(app)
    base = "/static/lab/"
    for climb in client.get(base + "catalog.json").json():
        key = climb["id"]
        assert client.get(f"{base}assets/{key}-relief.bin").content[:2] == b"\x1f\x8b"
        for suffix in ("light", "cover"):
            assert client.get(f"{base}assets/{key}-{suffix}.webp").content[8:12] == b"WEBP"
        photo = "angliru-pnoa" if key == "angliru" else key + "-ortho"
        for name in (photo, key + "-horizon", key + "-preview"):
            response = client.get(f"{base}assets/{name}.jpg")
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
    for route, count in (("angliru", 2457), ("portalet", len(points))):
        scene = client.get(base + route + "-scene.json").json()
        rows = scene["rows"]
        assert len(rows) == count and scene["buildings"]
        assert all(len(row) == 13 and 350 <= row[0] <= 700 for row in rows)
        if route == "portalet":
            assert rows[405][1] == -1 and rows[4872][1] == -2
            assert scene["water"] and [13965, "Gabas"] in scene["signs"]


def test_village_corners_are_round():
    from math import atan2, degrees

    client = TestClient(app)
    # Climb records and ghosts depend on the length.
    for key, count, start in (("morcuera", 1874, 0), ("navafria", 2295, 0), ("canencia", 1515, 0),
                              ("blanque", 1888, 0), ("aubisque", 3630, 1100)):
        points = client.get(f"/static/lab/{key}.json").json()
        assert len(points) == count
        bearings = [degrees(atan2((b[0] - a[0]) * 81200, (b[1] - a[1]) * 111100))
                    for a, b in zip(points[start:start + 90], points[start + 1:])]
        turns = [abs((b - a + 180) % 360 - 180) for a, b in zip(bearings, bearings[3:])]
        assert max(turns) < 65, key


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


def test_landscape_geometry():
    """The verge starts at the asphalt, stays on the ground and the valley never covers the road."""
    import subprocess
    from pathlib import Path

    subprocess.run(["node", "--input-type=module", "-e", """
      import assert from 'node:assert/strict';
      import {readFileSync} from 'node:fs';
      import {route, land} from './engine/land.js';
      import {ribbon, CHUNK} from './engine/ground.js';
      import {plant} from './engine/flora.js';
      const read = f => readFileSync(f);
      global.fetch = async url => ({ok: true, arrayBuffer: async () => { const b = read(url); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length); }});
      const climbs = JSON.parse(read('catalog.json'));
      await Promise.all(climbs.map(async ({id}) => {
        const points = JSON.parse(read(id + '.json')), scene = JSON.parse(read(id + '-scene.json'));
        assert.equal(scene.grid.length, 6, id);
        const path = route(points, scene.rows), ground = await land('./', id, path, scene);
        // The curve goes through every point of the public altimetry.
        for (let i = 0; i < points.length; i += 97) assert.ok(Math.abs(path.at(i * 5)[1] - points[i][2]) < 1e-9);
        let above = 0, count = 0;
        for (let m = 0; m < path.end; m += 7) {
          // Next to bridges and tunnels the ground leaves the road on purpose.
          const row = Math.floor(m / 5);
          if (scene.rows.slice(Math.max(0, row - 1), row + 3).some(r => r[1])) continue;
          const p = path.at(m), r = path.right(m);
          assert.ok(Math.abs(Math.hypot(...r) - 1) < 1e-9);
          for (const x of [-0.8, 0, 0.8]) {
            const w = x * path.half(m);
            count++;
            if (ground.valley(p[0] + r[0] * w, p[2] + r[1] * w) > p[1]) above++;
          }
          for (const side of [-1, 1]) {
            assert.ok(ground.reach(m, side) > 0, id);
            assert.ok(Math.abs(ground.section(m, side, 0)) < 0.35, id + ' ' + m);
          }
        }
        assert.ok(above / count < 0.004, id + ' valley over the road: ' + above + '/' + count);
        for (const start of [-CHUNK, 0, Math.floor(path.end / 2 / CHUNK) * CHUNK, Math.floor(path.end / CHUNK) * CHUNK]) {
          const {position, normal, road} = ribbon(ground, path, start);
          for (const list of [position, normal, road]) assert.ok(list.every(Number.isFinite), id);
        }
        // Same forest in every session, never on the asphalt.
        const cover = {width: 64, height: 64, data: new Uint8Array(64 * 64 * 4).fill(120)};
        const [x, , z] = path.at(path.end / 2), a = plant(ground, scene.biome, cover, x - 40, z - 40, 80);
        assert.deepEqual(a.all, plant(ground, scene.biome, cover, x - 40, z - 40, 80).all);
        assert.ok(a.all.length > 0 && a.all.every(Number.isFinite));
        for (let i = 0; i < a.all.length; i += 8) assert.ok(ground.ground(a.all[i], a.all[i + 2]).edge > 2, id);
      }));
    """], cwd=Path(__file__).resolve().parents[1] / "static/lab", check=True)


def test_quality_adapts_to_slow_machines_only():
    import subprocess
    from pathlib import Path

    subprocess.run(["node", "--input-type=module", "-e", """
      import assert from 'node:assert/strict';
      import {governor} from './engine/quality.js';
      function run(cost, seconds) {
        let scale = 1, now = 1000, changes = 0;
        const g = governor(s => { scale = s; changes++; });
        for (const end = now + seconds * 1000; now < end;) { now += cost(scale); g.tick(now); }
        return {level: g.level, changes};
      }
      assert.deepEqual(run(() => 16.7, 60), {level: 0, changes: 0});
      // Limited by pixels: goes down until it is fluid and settles.
      const slow = run(s => Math.max(16.7, 30 * s * s), 120);
      assert.ok(slow.level > 0 && slow.level < 4 && slow.changes < 8, JSON.stringify(slow));
      assert.deepEqual(run(() => 20, 60), {level: 0, changes: 0}); // 50 Hz
      // A 30 Hz screen gains nothing from less detail.
      assert.equal(run(() => 33.3, 60).level, 0);
    """], cwd=Path(__file__).resolve().parents[1] / "static/lab", check=True)


def test_scenery_near_a_new_position_is_built_first():
    import subprocess
    from pathlib import Path

    subprocess.run(["node", "--input-type=module", "-e", """
      import assert from 'node:assert/strict';
      import {scheduler, stream} from './engine/stream.js';
      const tasks = scheduler(), cells = Array.from({length: 200}, (_, i) => ({x: i * 100, z: 0}));
      const built = [], s = stream(tasks, {cells, radius: 1000, build: c => built.push(c.x), drop() {}});
      const move = (x, urgent) => { built.length = 0; s.update(x, 0); tasks.sort(); return tasks.run(0, urgent); };
      // Only what surrounds the rider is urgent; the rest is left for the next frames.
      assert.equal(move(0, 250), 8);
      assert.deepEqual(built, [0, 100, 200]);
      // Work queued for a place already left behind is dropped.
      move(10000, 250);
      assert.deepEqual(built.toSorted((a, b) => a - b), [9800, 9900, 10000, 10100, 10200]);
      while (tasks.run(5));
      assert.equal(s.live.size, 21);
      s.clear();
      assert.equal(s.live.size, 0);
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
