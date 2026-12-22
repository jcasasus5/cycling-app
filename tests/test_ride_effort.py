import time
from types import SimpleNamespace

import pytest

from app import db, main
from app.models import RideEffort

# (name, [(first second, seconds, watts)], since second, expected (end second, minutes, watts, ftp))
# Mirrored in tests/sql/best_ride_effort.sql.
CASES = [
    ("steady hour", [(0, 3600, 240)], 0, (3599, 60, 240, 240)),
    ("hour with a late gap", [(0, 3000, 240), (3100, 500, 240)], 0, (3599, 60, 233, 233)),
    ("too short", [(0, 900, 300)], 0, None),
    ("resumed days later", [(0, 900, 260), (259200, 900, 260)], 0, None),
    ("spike is capped", [(0, 1199, 200), (1199, 1, 32767)], 0, (1199, 20, 202, 191)),
    ("before the last test", [(0, 1500, 280)], 1000, None),
    ("after the last test", [(0, 1500, 300), (1500, 1200, 250)], 1499, (2699, 20, 250, 238)),
]


@pytest.fixture(autouse=True)
def database(tmp_path, monkeypatch):
    monkeypatch.setattr(db, "DB_PATH", tmp_path / "effort.db")
    db.init_db()


def add_ride(blocks, start_ms, step=1000):
    with db.connect() as conn:
        ride = conn.execute("""
            INSERT INTO activities (started_at, ended_at, status, active_seconds, total_seconds, distance_km,
              avg_power_w, max_power_w, avg_cadence_rpm, avg_speed_kph, completed_elevation_m, route_name)
            VALUES ('', '', 'completed', 1, 1, 1, 1, 1, 1, 1, 1, 'Angliru')
        """).lastrowid
        conn.executemany(
            "INSERT INTO activity_samples (activity_id, timestamp_ms, elapsed_seconds, km, speed_kph, cadence_rpm,"
            " power_w, grade_percent, altitude_m, paused) VALUES (?, ?, 1, 1, 1, 1, ?, 1, 1, 0)",
            [(ride, start_ms + second * step, watts) for first, count, watts in blocks for second in range(first, first + count)],
        )
    return ride


@pytest.mark.parametrize("blocks,since,expected", [case[1:] for case in CASES], ids=[case[0] for case in CASES])
def test_best_effort(blocks, since, expected):
    start = 1_790_000_000_000
    ride = add_ride(blocks, start)
    effort = db.best_ride_effort(start + since * 1000 if since else 0)
    if expected is None:
        assert effort is None
    else:
        end, minutes, power, ftp = expected
        assert effort == RideEffort(activity_id=ride, route_name="Angliru", ended_ms=start + end * 1000,
                                    minutes=minutes, power_w=power, ftp_w=ftp)


def test_extra_samples_in_a_window_do_not_inflate_the_average():
    add_ride([(0, 2000, 250)], 1_790_000_000_000, step=800)
    assert db.best_ride_effort(0).power_w == 250


def test_endpoint_ignores_efforts_older_than_90_days(monkeypatch):
    monkeypatch.setattr(main, "auth_enabled", lambda: False)
    now = int(time.time() * 1000)
    add_ride([(0, 1200, 300)], now - 91 * 86_400_000)
    assert main.get_best_ride_effort(0, SimpleNamespace()) is None
    add_ride([(0, 1200, 200)], now - 86_400_000)
    assert main.get_best_ride_effort(0, SimpleNamespace()).ftp_w == 190
