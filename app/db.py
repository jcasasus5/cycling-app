from __future__ import annotations

import json
import os
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterator

from app.models import (
    Activity,
    ActivityCreate,
    ActivityDetail,
    ActivitySample,
    AppSettings,
    AppSettingsUpdate,
    BlogPost,
    BlogPostDetail,
    ClimbGhost,
    ClimbRecord,
    RideEffort,
    Route,
    RouteCreate,
    RouteSegment,
    RouteWithSegments,
)


DB_PATH = Path(os.getenv("CYCLING_APP_DB", "data/cycling-app.db"))


def init_db() -> None:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    with connect() as conn:
        conn.executescript(
            """
            PRAGMA foreign_keys = ON;

            CREATE TABLE IF NOT EXISTS routes (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              name TEXT NOT NULL,
              distance_km REAL NOT NULL,
              elevation_gain_m REAL NOT NULL,
              start_altitude_m REAL NOT NULL,
              end_altitude_m REAL NOT NULL,
              avg_grade_percent REAL NOT NULL,
              max_grade_percent REAL NOT NULL,
              created_at TEXT NOT NULL,
              original_image_path TEXT
            );

            CREATE TABLE IF NOT EXISTS route_segments (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              route_id INTEGER NOT NULL REFERENCES routes(id) ON DELETE CASCADE,
              start_km REAL NOT NULL,
              end_km REAL NOT NULL,
              grade_percent REAL NOT NULL,
              start_altitude_m REAL NOT NULL,
              end_altitude_m REAL NOT NULL
            );

            CREATE TABLE IF NOT EXISTS activities (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              route_id INTEGER REFERENCES routes(id) ON DELETE SET NULL,
              route_name TEXT NOT NULL,
              started_at TEXT NOT NULL,
              ended_at TEXT NOT NULL,
              status TEXT NOT NULL,
              active_seconds INTEGER NOT NULL,
              total_seconds INTEGER NOT NULL,
              distance_km REAL NOT NULL,
              avg_power_w INTEGER NOT NULL,
              max_power_w INTEGER NOT NULL,
              avg_cadence_rpm INTEGER NOT NULL,
              avg_speed_kph REAL NOT NULL,
              completed_elevation_m REAL NOT NULL
            );

            CREATE TABLE IF NOT EXISTS activity_samples (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              activity_id INTEGER NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
              timestamp_ms INTEGER NOT NULL,
              elapsed_seconds INTEGER NOT NULL,
              km REAL NOT NULL,
              speed_kph REAL NOT NULL,
              cadence_rpm INTEGER NOT NULL,
              power_w INTEGER NOT NULL,
              grade_percent REAL NOT NULL,
              altitude_m REAL NOT NULL,
              paused INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS app_settings (
              key TEXT PRIMARY KEY,
              value TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS imported_images (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              path TEXT NOT NULL,
              created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS strava_connections (
              user_id TEXT PRIMARY KEY,
              athlete_id TEXT NOT NULL,
              athlete_name TEXT NOT NULL,
              access_token_encrypted TEXT NOT NULL,
              refresh_token_encrypted TEXT NOT NULL,
              expires_at INTEGER NOT NULL,
              connected_at TEXT NOT NULL,
              updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS blog_posts (
              id INTEGER PRIMARY KEY AUTOINCREMENT,
              slug TEXT NOT NULL UNIQUE,
              title TEXT NOT NULL,
              description TEXT NOT NULL,
              content TEXT NOT NULL,
              image_url TEXT NOT NULL,
              image_alt TEXT NOT NULL,
              published_at TEXT NOT NULL,
              updated_at TEXT NOT NULL,
              source_post_id TEXT NOT NULL UNIQUE,
              delivery_ids TEXT NOT NULL
            );
            """
        )
        _ensure_sqlite_column(conn, "activities", "strava_upload_id", "TEXT NOT NULL DEFAULT ''")
        _ensure_sqlite_column(conn, "activities", "strava_activity_id", "TEXT NOT NULL DEFAULT ''")
        _ensure_sqlite_column(conn, "activities", "strava_status", "TEXT NOT NULL DEFAULT ''")
        _ensure_sqlite_column(conn, "activities", "strava_error", "TEXT NOT NULL DEFAULT ''")
        _ensure_sqlite_column(conn, "routes", "is_public", "INTEGER NOT NULL DEFAULT 0")
        # Apply the change of descent defaults once, preserving future manual 10% limits.
        if conn.execute("INSERT OR IGNORE INTO app_settings VALUES ('automatic_descents_v1', '1')").rowcount:
            conn.execute("""
                INSERT OR REPLACE INTO app_settings (key, value)
                SELECT 'enable_negative_grades', 'false' FROM app_settings
                WHERE key = 'trainer_descent_limit' AND CAST(value AS REAL) = 0
            """)
            conn.execute("DELETE FROM app_settings WHERE key = 'trainer_descent_limit' AND CAST(value AS REAL) = 10")
        conn.execute("UPDATE routes SET is_public = 0 WHERE is_public <> 0")
        _ensure_sqlite_column(conn, "activities", "route_name", "TEXT NOT NULL DEFAULT ''")
        conn.execute("""
            UPDATE activities SET route_name = COALESCE(
                (SELECT name FROM routes WHERE routes.id = activities.route_id), 'Ruta eliminada'
            ) WHERE route_name = ''
        """)
        conn.commit()
        _preserve_activity_routes(conn)


def _preserve_activity_routes(conn: sqlite3.Connection) -> None:
    foreign_keys = conn.execute("PRAGMA foreign_key_list(activities)").fetchall()
    if any(row["from"] == "route_id" and row["on_delete"] == "SET NULL" for row in foreign_keys):
        return
    # SQLite requires a table rebuild to change a foreign key. Disable cascades
    # only on this connection so dropping the old table cannot delete samples.
    conn.execute("PRAGMA foreign_keys = OFF")
    try:
        conn.execute("BEGIN IMMEDIATE")
        schema = conn.execute("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'activities'").fetchone()[0]
        new_schema = schema.replace("CREATE TABLE activities", "CREATE TABLE activities_preserved", 1).replace(
            "route_id INTEGER NOT NULL REFERENCES routes(id) ON DELETE CASCADE",
            "route_id INTEGER REFERENCES routes(id) ON DELETE SET NULL",
            1,
        )
        if "CREATE TABLE activities_preserved" not in new_schema or "ON DELETE SET NULL" not in new_schema:
            raise sqlite3.DatabaseError("No se ha reconocido el esquema de actividades para migrarlo de forma segura.")
        indexes_and_triggers = conn.execute("""
            SELECT sql FROM sqlite_master WHERE tbl_name = 'activities'
            AND type IN ('index', 'trigger') AND sql IS NOT NULL
        """).fetchall()
        sequence = conn.execute("SELECT seq FROM sqlite_sequence WHERE name = 'activities'").fetchone()
        conn.execute(new_schema)
        conn.execute("INSERT INTO activities_preserved SELECT * FROM activities")
        conn.execute("DROP TABLE activities")
        conn.execute("ALTER TABLE activities_preserved RENAME TO activities")
        if sequence:
            conn.execute("UPDATE sqlite_sequence SET seq = MAX(seq, ?) WHERE name = 'activities'", (sequence[0],))
        for row in indexes_and_triggers:
            conn.execute(row[0])
        if conn.execute("PRAGMA foreign_key_check").fetchall():
            raise sqlite3.IntegrityError("La migración de actividades no ha superado la comprobación de integridad.")
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.execute("PRAGMA foreign_keys = ON")


@contextmanager
def connect() -> Iterator[sqlite3.Connection]:
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    try:
        yield conn
        conn.commit()
    finally:
        conn.close()


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _ensure_sqlite_column(conn: sqlite3.Connection, table: str, column: str, definition: str) -> None:
    columns = {row["name"] for row in conn.execute(f"PRAGMA table_info({table})").fetchall()}
    if column not in columns:
        conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} {definition}")


def row_to_route(row: sqlite3.Row) -> Route:
    return Route(
        id=row["id"],
        name=row["name"],
        is_public=bool(row["is_public"]),
        distance_km=row["distance_km"],
        elevation_gain_m=row["elevation_gain_m"],
        start_altitude_m=row["start_altitude_m"],
        end_altitude_m=row["end_altitude_m"],
        avg_grade_percent=row["avg_grade_percent"],
        max_grade_percent=row["max_grade_percent"],
        created_at=row["created_at"],
        original_image_path=row["original_image_path"],
    )


def row_to_segment(row: sqlite3.Row) -> RouteSegment:
    return RouteSegment(
        id=row["id"],
        route_id=row["route_id"],
        start_km=row["start_km"],
        end_km=row["end_km"],
        grade_percent=row["grade_percent"],
        start_altitude_m=row["start_altitude_m"],
        end_altitude_m=row["end_altitude_m"],
    )


def row_to_activity(row: sqlite3.Row) -> Activity:
    return Activity(
        id=row["id"],
        route_id=row["route_id"],
        route_name=row["route_name"],
        started_at=row["started_at"],
        ended_at=row["ended_at"],
        status=row["status"],
        active_seconds=row["active_seconds"],
        total_seconds=row["total_seconds"],
        distance_km=row["distance_km"],
        avg_power_w=row["avg_power_w"],
        max_power_w=row["max_power_w"],
        avg_cadence_rpm=row["avg_cadence_rpm"],
        avg_speed_kph=row["avg_speed_kph"],
        completed_elevation_m=row["completed_elevation_m"],
        strava_upload_id=row["strava_upload_id"],
        strava_activity_id=row["strava_activity_id"],
        strava_status=row["strava_status"],
        strava_error=row["strava_error"],
    )


def row_to_sample(row: sqlite3.Row) -> ActivitySample:
    return ActivitySample(
        id=row["id"],
        activity_id=row["activity_id"],
        timestamp_ms=row["timestamp_ms"],
        elapsed_seconds=row["elapsed_seconds"],
        km=row["km"],
        speed_kph=row["speed_kph"],
        cadence_rpm=row["cadence_rpm"],
        power_w=row["power_w"],
        grade_percent=row["grade_percent"],
        altitude_m=row["altitude_m"],
        paused=bool(row["paused"]),
    )


def list_routes() -> list[Route]:
    with connect() as conn:
        rows = conn.execute("SELECT * FROM routes ORDER BY created_at DESC").fetchall()
        return [row_to_route(row) for row in rows]


def get_route(route_id: int) -> RouteWithSegments | None:
    with connect() as conn:
        route_row = conn.execute("SELECT * FROM routes WHERE id = ?", (route_id,)).fetchone()
        if route_row is None:
            return None
        segment_rows = conn.execute(
            "SELECT * FROM route_segments WHERE route_id = ? ORDER BY start_km ASC",
            (route_id,),
        ).fetchall()
        route = row_to_route(route_row)
        return RouteWithSegments(**route.model_dump(), segments=[row_to_segment(row) for row in segment_rows])


def create_route(draft: RouteCreate) -> RouteWithSegments:
    with connect() as conn:
        cur = conn.execute(
            """
            INSERT INTO routes (
              name, distance_km, elevation_gain_m, start_altitude_m, end_altitude_m,
              avg_grade_percent, max_grade_percent, created_at, original_image_path, is_public
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                draft.name,
                draft.distance_km,
                draft.elevation_gain_m,
                draft.start_altitude_m,
                draft.end_altitude_m,
                draft.avg_grade_percent,
                draft.max_grade_percent,
                now_iso(),
                draft.original_image_path,
                False,
            ),
        )
        route_id = cur.lastrowid
        for segment in draft.segments:
            conn.execute(
                """
                INSERT INTO route_segments (
                  route_id, start_km, end_km, grade_percent, start_altitude_m, end_altitude_m
                ) VALUES (?, ?, ?, ?, ?, ?)
                """,
                (
                    route_id,
                    segment.start_km,
                    segment.end_km,
                    segment.grade_percent,
                    segment.start_altitude_m,
                    segment.end_altitude_m,
                ),
            )
    route = get_route(route_id)
    assert route is not None
    return route


def update_route(route_id: int, draft: RouteCreate) -> RouteWithSegments | None:
    if get_route(route_id) is None:
        return None
    with connect() as conn:
        conn.execute(
            """
            UPDATE routes SET
              name = ?, distance_km = ?, elevation_gain_m = ?, start_altitude_m = ?, end_altitude_m = ?,
              avg_grade_percent = ?, max_grade_percent = ?, original_image_path = ?, is_public = ?
            WHERE id = ?
            """,
            (
                draft.name,
                draft.distance_km,
                draft.elevation_gain_m,
                draft.start_altitude_m,
                draft.end_altitude_m,
                draft.avg_grade_percent,
                draft.max_grade_percent,
                draft.original_image_path,
                False,
                route_id,
            ),
        )
        conn.execute("DELETE FROM route_segments WHERE route_id = ?", (route_id,))
        for segment in draft.segments:
            conn.execute(
                """
                INSERT INTO route_segments (
                  route_id, start_km, end_km, grade_percent, start_altitude_m, end_altitude_m
                ) VALUES (?, ?, ?, ?, ?, ?)
                """,
                (
                    route_id,
                    segment.start_km,
                    segment.end_km,
                    segment.grade_percent,
                    segment.start_altitude_m,
                    segment.end_altitude_m,
                ),
            )
    return get_route(route_id)


def delete_route(route_id: int) -> None:
    with connect() as conn:
        conn.execute("DELETE FROM routes WHERE id = ?", (route_id,))


def duplicate_route(route_id: int) -> RouteWithSegments | None:
    route = get_route(route_id)
    if route is None:
        return None
    draft = RouteCreate(
        name=f"{route.name} copia",
        distance_km=route.distance_km,
        elevation_gain_m=route.elevation_gain_m,
        start_altitude_m=route.start_altitude_m,
        end_altitude_m=route.end_altitude_m,
        avg_grade_percent=route.avg_grade_percent,
        max_grade_percent=route.max_grade_percent,
        original_image_path=route.original_image_path,
        segments=[segment.model_dump(exclude={"id", "route_id"}) for segment in route.segments],
    )
    return create_route(draft)


def get_settings() -> AppSettings:
    settings = AppSettings(openai_api_key=os.getenv("OPENAI_API_KEY", ""))
    with connect() as conn:
        rows = conn.execute("SELECT key, value FROM app_settings").fetchall()
    data = settings.model_dump()
    for row in rows:
        key = row["key"]
        if key not in data:
            continue
        default = data[key]
        if isinstance(default, bool):
            data[key] = row["value"].strip().lower() in {"true", "1", "yes", "on"}
        elif isinstance(default, (int, float)):
            data[key] = float(row["value"])
        elif isinstance(default, (dict, list)):
            try:
                data[key] = json.loads(row["value"])
            except json.JSONDecodeError:
                data[key] = default
        else:
            data[key] = row["value"]
    data["openai_api_key_configured"] = bool(data["openai_api_key"])
    return AppSettings(**data)


def update_settings(settings: AppSettingsUpdate | AppSettings) -> AppSettings:
    current = get_settings()
    api_key = current.openai_api_key
    if getattr(settings, "clear_openai_api_key", False):
        api_key = ""
    elif settings.openai_api_key.strip():
        api_key = settings.openai_api_key.strip()
    values = {
        **settings.model_dump(exclude={"clear_openai_api_key", "openai_api_key_configured", "can_manage_import_key"}),
        "openai_api_key": api_key,
    }
    if values["display_name"] is None:
        del values["display_name"]
    with connect() as conn:
        for key, value in values.items():
            conn.execute(
                "INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                (key, serialize_setting_value(value)),
            )
    return get_settings()


def serialize_setting_value(value: object) -> str:
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, (dict, list)):
        return json.dumps(value)
    return str(value)


def save_imported_image(path: str) -> None:
    with connect() as conn:
        conn.execute("INSERT INTO imported_images (path, created_at) VALUES (?, ?)", (path, now_iso()))


def list_activities() -> list[Activity]:
    with connect() as conn:
        rows = conn.execute(
            """
            SELECT * FROM activities
            ORDER BY started_at DESC
            """
        ).fetchall()
    return [row_to_activity(row) for row in rows]


def get_activity(activity_id: int) -> ActivityDetail | None:
    with connect() as conn:
        activity_row = conn.execute(
            """
            SELECT * FROM activities
            WHERE activities.id = ?
            """,
            (activity_id,),
        ).fetchone()
        if activity_row is None:
            return None
        sample_rows = conn.execute(
            "SELECT * FROM activity_samples WHERE activity_id = ? ORDER BY elapsed_seconds ASC",
            (activity_id,),
        ).fetchall()
    return ActivityDetail(activity=row_to_activity(activity_row), samples=[row_to_sample(row) for row in sample_rows])


def best_ride_effort(since_ms: int) -> RideEffort | None:
    # Keep in step with best_ride_effort in supabase/migrations.
    with connect() as conn:
        row = conn.execute(
            """
            WITH efforts AS (
              SELECT s.activity_id, a.route_name, s.timestamp_ms,
                sum(min(s.power_w, 2000)) OVER w20 / max(1200.0, count(*) OVER w20) AS w20, count(*) OVER w20 AS n20,
                sum(min(s.power_w, 2000)) OVER w60 / max(3600.0, count(*) OVER w60) AS w60, count(*) OVER w60 AS n60
              FROM activities a JOIN activity_samples s ON s.activity_id = a.id
              WHERE s.timestamp_ms > ?
              WINDOW w20 AS (PARTITION BY s.activity_id ORDER BY s.timestamp_ms RANGE BETWEEN 1199999 PRECEDING AND CURRENT ROW),
                     w60 AS (PARTITION BY s.activity_id ORDER BY s.timestamp_ms RANGE BETWEEN 3599999 PRECEDING AND CURRENT ROW)
            ), best AS (
              SELECT *, CASE WHEN n60 >= 3420 AND (n20 < 1140 OR w60 > w20 * 0.95) THEN 60 ELSE 20 END AS minutes
              FROM efforts
              WHERE n20 >= 1140 OR n60 >= 3420
            )
            SELECT activity_id, route_name, timestamp_ms AS ended_ms, minutes,
              CAST(round(CASE minutes WHEN 60 THEN w60 ELSE w20 END) AS INTEGER) AS power_w,
              CAST(round(CASE minutes WHEN 60 THEN w60 ELSE w20 * 0.95 END) AS INTEGER) AS ftp_w
            FROM best
            ORDER BY CASE minutes WHEN 60 THEN w60 ELSE w20 * 0.95 END DESC, timestamp_ms DESC, activity_id DESC
            LIMIT 1
            """,
            (since_ms,),
        ).fetchone()
    return RideEffort(**dict(row)) if row else None


# Rides before this date advanced at the trainer's wheel speed, not by power,
# weight and gradient, so their times can't be compared with later ones.
CLIMB_RECORDS_SINCE = "2026-12-22T11:30"


def climb_clock(rows: list[sqlite3.Row], end_km: float) -> tuple[list[float], float]:
    """Start time of every sample and time at the summit, in seconds.

    Keep in step with climb_bests in supabase/migrations and with rideClock and
    finishSeconds in static/lab/ghost-track.js.
    """
    times: list[float] = []
    clock = 0.0
    for previous, row in zip([None, *rows], rows):
        gap = row["timestamp_ms"] - previous["timestamp_ms"] if previous else 0
        clock += gap / 1000 if gap > 1500 else 1
        times.append(clock - 1)
    last = rows[-1]
    part = (end_km - last["km"]) * 3600 / last["speed_kph"] if last["speed_kph"] > 0 else 1
    return times, clock - 1 + min(1, max(0, part))


def _best_climb(cover: str, km: float) -> tuple[sqlite3.Row, list[sqlite3.Row], list[float], float] | None:
    # Local mode has a single rider.
    best = None
    with connect() as conn:
        rides = conn.execute(
            """
            SELECT a.id, a.ended_at, r.distance_km
            FROM routes r JOIN activities a ON a.route_id = r.id
            WHERE r.original_image_path = ? AND a.status = 'completed' AND a.avg_power_w > 0
              AND a.started_at >= ? AND r.distance_km >= ? - 0.0005 AND a.distance_km >= r.distance_km - 0.0005
            ORDER BY a.ended_at, a.id
            """,
            (cover, CLIMB_RECORDS_SINCE, km),
        ).fetchall()
        for ride in rides:
            rows = conn.execute(
                "SELECT timestamp_ms, km, speed_kph, cadence_rpm FROM activity_samples"
                " WHERE activity_id = ? ORDER BY timestamp_ms, id",
                (ride["id"],),
            ).fetchall()
            if not rows:
                continue
            times, seconds = climb_clock(rows, ride["distance_km"])
            if best is None or round(seconds, 1) < round(best[3], 1):
                best = (ride, rows, times, seconds)
    return best


def climb_leaderboard(cover: str, km: float) -> list[ClimbRecord]:
    best = _best_climb(cover, km)
    if best is None:
        return []
    ride, _, _, seconds = best
    return [
        ClimbRecord(
            place=1,
            activity_id=ride["id"],
            name=get_settings().display_name or "Ciclista",
            is_me=True,
            seconds=round(seconds, 1),
            finished_on=ride["ended_at"][:10],
        )
    ]


def climb_ghost(cover: str, km: float, activity_id: int) -> ClimbGhost | None:
    best = _best_climb(cover, km)
    if best is None or best[0]["id"] != activity_id:
        return None
    _, rows, times, seconds = best
    return ClimbGhost(
        seconds=round(seconds, 1),
        times=[round(value, 1) for value in times],
        meters=[round(row["km"] * 1000, 1) for row in rows],
        cadence=[row["cadence_rpm"] for row in rows],
    )


def delete_activity(activity_id: int) -> None:
    with connect() as conn:
        conn.execute("DELETE FROM activities WHERE id = ?", (activity_id,))


def update_activity_strava_status(
    activity_id: int,
    *,
    upload_id: str = "",
    strava_activity_id: str = "",
    status: str,
    error: str = "",
) -> None:
    with connect() as conn:
        conn.execute(
            """
            UPDATE activities SET
              strava_upload_id = ?, strava_activity_id = ?, strava_status = ?, strava_error = ?
            WHERE id = ?
            """,
            (upload_id, strava_activity_id, status, error, activity_id),
        )


def get_strava_connection(user_id: str) -> dict[str, object] | None:
    with connect() as conn:
        row = conn.execute("SELECT * FROM strava_connections WHERE user_id = ?", (user_id,)).fetchone()
    return dict(row) if row else None


def save_strava_connection(user_id: str, connection: dict[str, object]) -> None:
    connected_at = str(connection.get("connected_at") or now_iso())
    with connect() as conn:
        conn.execute(
            """
            INSERT INTO strava_connections (
              user_id, athlete_id, athlete_name, access_token_encrypted,
              refresh_token_encrypted, expires_at, connected_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(user_id) DO UPDATE SET
              athlete_id = excluded.athlete_id,
              athlete_name = excluded.athlete_name,
              access_token_encrypted = excluded.access_token_encrypted,
              refresh_token_encrypted = excluded.refresh_token_encrypted,
              expires_at = excluded.expires_at,
              connected_at = excluded.connected_at,
              updated_at = excluded.updated_at
            """,
            (
                user_id,
                connection["athlete_id"],
                connection["athlete_name"],
                connection["access_token_encrypted"],
                connection["refresh_token_encrypted"],
                connection["expires_at"],
                connected_at,
                now_iso(),
            ),
        )


def delete_strava_connection(user_id: str) -> None:
    with connect() as conn:
        conn.execute("DELETE FROM strava_connections WHERE user_id = ?", (user_id,))


def create_activity(draft: ActivityCreate) -> Activity:
    with connect() as conn:
        cur = conn.execute(
            """
            INSERT INTO activities (
              route_id, started_at, ended_at, status, active_seconds, total_seconds, distance_km,
              avg_power_w, max_power_w, avg_cadence_rpm, avg_speed_kph, completed_elevation_m, route_name
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, (SELECT name FROM routes WHERE id = ?))
            """,
            (
                draft.route_id,
                draft.started_at,
                draft.ended_at,
                draft.status,
                draft.active_seconds,
                draft.total_seconds,
                draft.distance_km,
                draft.avg_power_w,
                draft.max_power_w,
                draft.avg_cadence_rpm,
                draft.avg_speed_kph,
                draft.completed_elevation_m,
                draft.route_id,
            ),
        )
        activity_id = cur.lastrowid
        for sample in draft.samples:
            conn.execute(
                """
                INSERT INTO activity_samples (
                  activity_id, timestamp_ms, elapsed_seconds, km, speed_kph, cadence_rpm,
                  power_w, grade_percent, altitude_m, paused
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    activity_id,
                    sample.timestamp_ms,
                    sample.elapsed_seconds,
                    sample.km,
                    sample.speed_kph,
                    sample.cadence_rpm,
                    sample.power_w,
                    sample.grade_percent,
                    sample.altitude_m,
                    int(sample.paused),
                ),
            )
    activity = get_activity(activity_id)
    assert activity is not None
    return activity.activity


def update_activity(activity_id: int, draft: ActivityCreate) -> Activity | None:
    if get_activity(activity_id) is None:
        return None
    with connect() as conn:
        conn.execute(
            """
            UPDATE activities SET
              route_name = CASE WHEN route_id IS NOT ? THEN (SELECT name FROM routes WHERE id = ?) ELSE route_name END,
              route_id = ?, started_at = ?, ended_at = ?, status = ?, active_seconds = ?,
              total_seconds = ?, distance_km = ?, avg_power_w = ?, max_power_w = ?,
              avg_cadence_rpm = ?, avg_speed_kph = ?, completed_elevation_m = ?
            WHERE id = ?
            """,
            (
                draft.route_id,
                draft.route_id,
                draft.route_id,
                draft.started_at,
                draft.ended_at,
                draft.status,
                draft.active_seconds,
                draft.total_seconds,
                draft.distance_km,
                draft.avg_power_w,
                draft.max_power_w,
                draft.avg_cadence_rpm,
                draft.avg_speed_kph,
                draft.completed_elevation_m,
                activity_id,
            ),
        )
        conn.execute("DELETE FROM activity_samples WHERE activity_id = ?", (activity_id,))
        for sample in draft.samples:
            conn.execute(
                """
                INSERT INTO activity_samples (
                  activity_id, timestamp_ms, elapsed_seconds, km, speed_kph, cadence_rpm,
                  power_w, grade_percent, altitude_m, paused
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    activity_id,
                    sample.timestamp_ms,
                    sample.elapsed_seconds,
                    sample.km,
                    sample.speed_kph,
                    sample.cadence_rpm,
                    sample.power_w,
                    sample.grade_percent,
                    sample.altitude_m,
                    int(sample.paused),
                ),
            )
    activity = get_activity(activity_id)
    return activity.activity if activity else None


def list_blog_posts() -> list[BlogPost]:
    with connect() as conn:
        rows = conn.execute("SELECT * FROM blog_posts ORDER BY published_at DESC, id DESC").fetchall()
    return [BlogPost(**dict(row)) for row in rows]


def get_blog_post(slug: str) -> BlogPostDetail | None:
    with connect() as conn:
        row = conn.execute("SELECT * FROM blog_posts WHERE slug = ?", (slug,)).fetchone()
    return BlogPostDetail(**dict(row)) if row else None


def publish_blog_post(article: dict[str, str | None]) -> dict[str, object]:
    """Same rules as public.publish_blog_post in the blog migration."""
    with connect() as conn:
        conn.execute("BEGIN IMMEDIATE")
        row = conn.execute(
            """SELECT id, slug FROM blog_posts
               WHERE EXISTS (SELECT 1 FROM json_each(delivery_ids) WHERE value = :delivery_id)""",
            article,
        ).fetchone()
        if row:
            return dict(row)
        row = conn.execute(
            """SELECT id, slug FROM blog_posts
               WHERE source_post_id IN (:post_id, :replaces_post_id) OR CAST(id AS TEXT) = :replaces_remote_id
               ORDER BY source_post_id = :post_id DESC, id LIMIT 1""",
            article,
        ).fetchone()
        if row:
            conn.execute(
                """UPDATE blog_posts SET title = :title, description = :description, content = :content,
                     image_url = :image_url, image_alt = :image_alt, updated_at = :now, source_post_id = :post_id,
                     delivery_ids = json_insert(delivery_ids, '$[#]', :delivery_id)
                   WHERE id = :id""",
                {**article, "now": now_iso(), "id": row["id"]},
            )
            return dict(row)
        slug, suffix = article["slug"], 1
        while conn.execute("SELECT 1 FROM blog_posts WHERE slug = ?", (slug,)).fetchone():
            suffix += 1
            slug = f"{article['slug']}-{suffix}"
        cursor = conn.execute(
            """INSERT INTO blog_posts (slug, title, description, content, image_url, image_alt, published_at,
                 updated_at, source_post_id, delivery_ids)
               VALUES (:slug, :title, :description, :content, :image_url, :image_alt, :published_at,
                 :now, :post_id, json_array(:delivery_id))""",
            {**article, "slug": slug, "now": now_iso()},
        )
        return {"id": cursor.lastrowid, "slug": slug}
