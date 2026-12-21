import pytest
from cryptography.fernet import Fernet
from fastapi import HTTPException

from app.auth import local_mode, require_user
from app.secrets import decrypt_secret, encrypt_secret


def test_vercel_without_supabase_fails_closed(monkeypatch):
    monkeypatch.setenv("VERCEL", "1")
    monkeypatch.delenv("SUPABASE_URL", raising=False)
    monkeypatch.delenv("SUPABASE_PUBLISHABLE_KEY", raising=False)

    assert local_mode() is False
    with pytest.raises(HTTPException) as exc:
        require_user(None)
    assert exc.value.status_code == 503


def test_local_mode_does_not_require_login(monkeypatch):
    monkeypatch.delenv("VERCEL", raising=False)
    monkeypatch.delenv("SUPABASE_URL", raising=False)
    monkeypatch.delenv("SUPABASE_PUBLISHABLE_KEY", raising=False)

    assert require_user(None).user_id == "local-user"


def test_openai_key_is_encrypted_at_rest(monkeypatch):
    monkeypatch.setenv("APP_ENCRYPTION_KEY", Fernet.generate_key().decode("ascii"))

    encrypted = encrypt_secret("sk-private")

    assert encrypted != "sk-private"
    assert decrypt_secret(encrypted) == "sk-private"


def test_shared_import_key_is_admin_only(monkeypatch):
    from app import supabase_db
    from app.auth import AuthContext
    from app.models import AppSettingsUpdate

    monkeypatch.setenv("APP_ENCRYPTION_KEY", Fernet.generate_key().decode())
    monkeypatch.setenv("CLIMBER_SHARED_KEY_TOKEN", "server-only")
    owner, rider = AuthContext("admin", ""), AuthContext("rider", "")
    rows = {}

    def request(auth, method, path, *, json=None, **kwargs):
        if path == "rpc/can_manage_import_key":
            return auth == owner
        if path == "rpc/import_key_ciphertext":
            assert json == {"server_token": "server-only"}
            return rows["admin"]["openai_api_key_encrypted"]
        assert path == "user_settings"
        if method == "POST":
            rows.setdefault(auth.user_id, {}).update(json)
        return [rows[auth.user_id]] if auth.user_id in rows else []

    monkeypatch.setattr(supabase_db, "_request", request)
    assert supabase_db.get_settings(owner).can_manage_import_key
    for changes in ({"openai_api_key": "replacement"}, {"clear_openai_api_key": True}):
        with pytest.raises(HTTPException) as error:
            supabase_db.update_settings(rider, AppSettingsUpdate(**changes))
        assert error.value.status_code == 403
    result = supabase_db.update_settings(owner, AppSettingsUpdate(openai_api_key="test-key"))
    assert result.openai_api_key_configured and result.openai_api_key == ""
    supabase_db.update_settings(owner, AppSettingsUpdate(rider_weight_kg=70))
    result = supabase_db.update_settings(rider, AppSettingsUpdate(rider_weight_kg=69))
    assert not result.can_manage_import_key and not result.openai_api_key
    assert "openai_api_key_encrypted" not in rows["rider"]
    assert supabase_db.get_openai_api_key(rider) == "test-key"
    supabase_db.update_settings(owner, AppSettingsUpdate(clear_openai_api_key=True))
    assert not supabase_db.get_openai_api_key(rider)
