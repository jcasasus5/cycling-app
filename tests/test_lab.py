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


def test_grimone_ascent_and_timing():
    client = TestClient(app)
    points = client.get("/static/lab/grimone.json").json()
    assert len(points) == 1727
    assert points[0][4] == 0
    assert points[-1][4] == 2738
    assert all(a[4] < b[4] for a, b in zip(points, points[1:]))
    assert 427 < sum(max(0, b[2]-a[2]) for a, b in zip(points, points[1:])) < 429


def test_rider_follows_video_position_and_survives_seeks():
    import subprocess
    from pathlib import Path

    subprocess.run(["node", "--input-type=module", "-e", """
      import assert from 'node:assert/strict';
      import {readFileSync} from 'node:fs';
      import { framing, contactOffset } from './framing.js';
      for (const [route,count] of [['valdrome',180],['grimone',5477]]) {
        const samples = JSON.parse(readFileSync(route+'-road.json'));
        assert.equal(samples.length,count);
        let last = framing(samples,0), min = 1, max = 0;
        for (let frame=0; frame<count*12.5; frame++) {
          const view = framing(samples,frame/25);
          min=Math.min(min,view.center);
          max=Math.max(max,view.center);
          assert(Math.abs(view.center - last.center) < .009);
          assert(Math.abs(view.heading) < .30);
          assert(Math.abs(contactOffset(view.center,390,363)) < 155);
          last=view;
        }
        assert(max-min > .10);
        assert.equal(framing(samples,9999).center,samples.at(-1)[0]);
        assert.equal(framing(samples,0).center,samples[0][0]);
      }
      assert.equal(contactOffset(.625,960,440),120);
      assert.equal(contactOffset(.625,390,360),80);
    """], cwd=Path(__file__).resolve().parents[1] / "static/lab", check=True)


def test_grimone_inline_ranges(monkeypatch):
    from app import lab_video

    client = TestClient(app)
    url = "/api/lab/grimone.mp4"
    size = lab_video.SIZE
    assert client.head(url).headers["content-length"] == str(size)
    assert lab_video.window("bytes=500-") == (500, 500 + lab_video.WINDOW - 1)

    async def read(start, end):
        assert (start, end) in [(0, 1), (size - 2, size - 1)]
        return b"ab"

    monkeypatch.setattr(lab_video, "read_window", read)
    for value, start in [("bytes=0-1", 0), ("bytes=-2", size - 2)]:
        response = client.get(url, headers={"Range": value})
        assert response.status_code == 206
        assert response.headers["content-type"] == "video/mp4"
        assert response.headers["content-disposition"] == "inline"
        assert response.headers["content-range"] == f"bytes {start}-{start+1}/{size}"
        assert response.content == b"ab"
    for value in ["bytes=4-1", "bytes=-0", f"bytes={size}-", "bytes=0-1,4-5"]:
        assert client.get(url, headers={"Range": value}).status_code == 416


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
      assert.equal(climbs.length,7);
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
        assert.ok(Math.abs(points.at(-1)[2]-summits[c.id])<3);
        assert.ok(!('segments' in profile));
        assert.equal(ridingSegment({reconstruction:profile},1).grade_percent,points[200][3]);
        assert.ok(points.every(p=>Math.abs(p[3])<(c.id==="angliru"?26:17)));
      }
      for(const name of ['Morcuera desde Rascafría','Navacerrada desde La Granja','Marie Blanque desde Bielle','Otro puerto']){
        assert.equal(climbFor({name,is_owner:true}),undefined);
      }
    """], cwd=Path(__file__).resolve().parents[1] / "static/lab", check=True)
