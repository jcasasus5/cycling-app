import pytest
from fastapi.testclient import TestClient

from app import climbs, db, main, supabase_db
from app.auth import AuthContext, require_user


@pytest.fixture
def client(tmp_path, monkeypatch):
    for name in ("SUPABASE_URL", "SUPABASE_PUBLISHABLE_KEY", "VERCEL", "STRAVA_CLIENT_ID"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setattr(db, "DB_PATH", tmp_path / "records.db")
    with TestClient(main.app) as client:
        yield client


def ride(client, seconds, *, key="angliru", km=None, status="completed", power=200, day=23, pause=0):
    route = client.post(f"/api/climbs/{key}").json()
    finish = route["distance_km"] if km is None else km
    start = 1_798_000_000_000
    samples = [{
        "timestamp_ms": start + i * 1000 + (pause * 1000 if i >= seconds // 2 else 0), "elapsed_seconds": i + 1,
        # The line is crossed half way through the last second.
        "km": finish - 0.005 if i == seconds - 1 else finish * i / seconds, "speed_kph": 36, "cadence_rpm": 82,
        "power_w": power, "grade_percent": 5, "altitude_m": 400, "paused": False,
    } for i in range(seconds)]
    response = client.post("/api/activities", json={
        "route_id": route["id"], "started_at": f"2026-12-{day}T12:00:00Z", "ended_at": f"2026-12-{day}T13:00:00Z", "status": status,
        "active_seconds": 1, "total_seconds": 1, "distance_km": finish, "avg_power_w": power, "max_power_w": 1,
        "avg_cadence_rpm": 1, "avg_speed_kph": 1, "completed_elevation_m": 1, "samples": samples,
    })
    assert response.status_code == 200
    return response.json()["id"]


def test_only_the_best_comparable_climb_counts(client):
    url = "/api/climbs/angliru/leaderboard"
    assert client.get(url).json() == []
    slow = ride(client, 33)
    best = ride(client, 20, pause=7)
    ride(client, 20, pause=60)
    ride(client, 9, km=12.2)
    ride(client, 9, status="partial")
    ride(client, 9, power=0)
    ride(client, 9, day=21)
    ride(client, 9, key="portalet")
    [record] = client.get(url).json()
    assert record == {"place": 1, "activity_id": best, "name": "Ciclista", "is_me": True,
                      "seconds": 26.5, "finished_on": "2026-12-23"}
    ghost = client.get(f"/api/climbs/angliru/ghosts/{best}").json()
    assert ghost["seconds"] == 26.5
    assert ghost["times"] == [*range(10), *range(17, 27)]
    assert ghost["meters"][1] == 614 and ghost["meters"][-1] == 12275
    assert ghost["cadence"] == [82] * 20
    assert client.get(f"/api/climbs/angliru/ghosts/{slow}").status_code == 404
    client.delete(f"/api/activities/{best}")
    assert client.get(url).json()[0]["activity_id"] == slow


def test_unknown_climb(client):
    assert client.get("/api/climbs/nope/leaderboard").status_code == 404
    assert client.get("/api/climbs/nope/ghosts/1").status_code == 404


def test_public_name_is_validated_and_survives_old_tabs(client):
    assert client.put("/api/settings", json={"display_name": "  Joaco   C. "}).json()["display_name"] == "Joaco C."
    assert client.put("/api/settings", json={"rider_weight_kg": 70}).json()["display_name"] == "Joaco C."
    for bad in ("x" * 25, "a\u202eb", "a\nb"):
        assert client.put("/api/settings", json={"display_name": bad}).status_code == 422
    assert client.put("/api/settings", json={"display_name": ""}).json()["display_name"] == ""


def test_supabase_uses_the_restricted_functions(client, monkeypatch):
    calls = []

    def request(auth, method, path, *, json=None, **_):
        calls.append((method, path, json))
        if path.endswith("leaderboard"):
            return [{"place": 1, "activity_id": 7, "name": "Ana", "is_me": False, "seconds": 5.2, "finished_on": "2026-12-23"}]
        return None

    monkeypatch.setattr(climbs, "auth_enabled", lambda: True)
    monkeypatch.setattr(supabase_db, "_request", request)
    main.app.dependency_overrides[require_user] = lambda: AuthContext("me", "token", "me@example.com")
    try:
        assert client.get("/api/climbs/angliru/leaderboard").json()[0]["name"] == "Ana"
        assert client.get("/api/climbs/angliru/ghosts/7").status_code == 404
    finally:
        main.app.dependency_overrides.clear()
    cover = "/static/lab/assets/angliru-preview.jpg"
    assert calls == [("POST", "rpc/climb_leaderboard", {"cover": cover, "km": 12.28}),
                     ("POST", "rpc/climb_ghost", {"cover": cover, "km": 12.28, "target_activity_id": 7})]
