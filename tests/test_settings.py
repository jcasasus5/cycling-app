from app import db
from app.models import AppSettings


def test_update_settings_persists_booleans_and_numbers(tmp_path):
    original_db_path = db.DB_PATH
    try:
        db.DB_PATH = tmp_path / "settings.db"
        db.init_db()

        db.update_settings(
            AppSettings(
                openai_api_key="test-key",
                enable_negative_grades=True,
                rider_weight_kg=66.5,
                bike_weight_kg=8.5,
                trainer_difficulty=75,
                trainer_max_grade=16,
                trainer_descent_limit=4.5,
                ftp_w=238,
                ftp_updated_at="2026-06-17T10:00:00Z",
                ftp_method="ramp",
                ftp_test_history=[{"method": "ramp", "ftp_w": 238}],
            )
        )

        settings = db.get_settings()

        assert settings.enable_negative_grades is True
        assert settings.rider_weight_kg == 66.5
        assert settings.bike_weight_kg == 8.5
        assert settings.trainer_difficulty == 75
        assert settings.trainer_max_grade == 16
        assert settings.trainer_descent_limit == 4.5
        assert settings.ftp_w == 238
        assert settings.ftp_updated_at == "2026-06-17T10:00:00Z"
        assert settings.ftp_method == "ramp"
        assert settings.ftp_test_history == [{"method": "ramp", "ftp_w": 238}]
    finally:
        db.DB_PATH = original_db_path


def test_get_settings_reads_legacy_capitalized_boolean(tmp_path):
    original_db_path = db.DB_PATH
    try:
        db.DB_PATH = tmp_path / "settings.db"
        db.init_db()

        with db.connect() as conn:
            conn.execute("INSERT INTO app_settings (key, value) VALUES (?, ?)", ("enable_negative_grades", "True"))

        settings = db.get_settings()

        assert settings.enable_negative_grades is True
    finally:
        db.DB_PATH = original_db_path


def test_legacy_descent_defaults_change_only_once(tmp_path, monkeypatch):
    for old, expected, enabled in [(10, 0, True), (0, 0, False), (6, 6, True)]:
        monkeypatch.setattr(db, "DB_PATH", tmp_path / f"legacy-{old}.db")
        with db.connect() as conn:
            conn.execute("CREATE TABLE app_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)")
            conn.execute("INSERT INTO app_settings VALUES ('trainer_descent_limit', ?)", (old,))
        db.init_db()
        assert db.get_settings().trainer_descent_limit == expected
        assert db.get_settings().enable_negative_grades is enabled
        db.update_settings(AppSettings(trainer_descent_limit=10))
        db.init_db()
        assert db.get_settings().trainer_descent_limit == 10
