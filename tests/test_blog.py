import hashlib
import hmac
import json

import httpx
import pytest
from fastapi.testclient import TestClient

from app import db, main, supabase_db

SECRET = "test-secret"


@pytest.fixture
def client(tmp_path, monkeypatch):
    for name in ("SUPABASE_URL", "SUPABASE_PUBLISHABLE_KEY", "VERCEL", "VERCEL_PROJECT_PRODUCTION_URL"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("IFLYSEO_WEBHOOK_SECRET", SECRET)
    monkeypatch.setattr(db, "DB_PATH", tmp_path / "blog.db")
    with TestClient(main.app) as client:
        yield client


def send(client, payload, secret=SECRET):
    body = json.dumps(payload).encode()
    signature = "sha256=" + hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()
    return client.post("/api/iflyseo", content=body, headers={"X-iFlySEO-Signature": signature})


def delivery(number=1, **changes):
    return {
        "event": "post.publish", "delivery_id": f"d{number}", "post_id": f"p{number}",
        "title": "Cómo subir el Angliru", "content": "<p>Empieza <strong>despacio</strong>.</p>",
        "slug": "subir-angliru", "meta_description": "Ritmo y desarrollos",
        "header_image_url": "https://img.example/a.jpg", "header_image_alt": "Rampa",
        "published_at": "2026-12-24T10:00:00+00:00",
        "target": {"category_ids": [], "tag_ids": [], "author_ids": []},
        "replaces_post_id": None, "replaces_remote_id": None, "replaces_url": None, **changes,
    }


def test_connection_check_and_signature(client, monkeypatch):
    check = {"event": "post.verify", "challenge": "abc"}
    assert send(client, check).json() == {"challenge": "abc"}
    assert send(client, check, secret="other").status_code == 401
    assert client.post("/api/iflyseo", json=delivery()).status_code == 401
    assert send(client, {"event": "post.verify"}).status_code == 400
    assert send(client, ["post.publish"]).status_code == 400
    assert send(client, delivery(title=" ")).status_code == 400
    assert db.list_blog_posts() == []
    monkeypatch.delenv("IFLYSEO_WEBHOOK_SECRET")
    assert send(client, check).status_code == 503


def test_published_article_is_readable_without_javascript(client):
    result = send(client, delivery(title='Subir </script> "fácil"')).json()
    assert result == {"id": "1", "url": "http://testserver/blog/subir-angliru"}
    page = client.get("/blog/subir-angliru")
    assert "<p>Empieza <strong>despacio</strong>.</p>" in page.text
    assert '<link rel="canonical" href="http://testserver/blog/subir-angliru" />' in page.text
    assert "24 de diciembre de 2026" in page.text
    assert "</script> " not in page.text
    data = page.text.split('<script type="application/ld+json">')[1].split("</script>")[0]
    assert json.loads(data)["headline"] == 'Subir </script> "fácil"'
    # Articles share the origin of the signed-in app.
    policy = page.headers["content-security-policy"]
    assert "default-src 'none'" in policy and "script-src" not in policy
    assert 'href="/blog/subir-angliru"' in client.get("/blog").text
    assert "<loc>http://testserver/blog/subir-angliru</loc>" in client.get("/sitemap.xml").text
    assert "Sitemap: http://testserver/sitemap.xml" in client.get("/robots.txt").text
    assert client.head("/blog/subir-angliru").status_code == 200


def test_missing_article_is_not_cached_or_indexed(client):
    page = client.get("/blog/nada")
    assert page.status_code == 404 and page.headers["cache-control"] == "no-store"
    assert "noindex" in page.text


def test_repeated_deliveries_and_new_versions(client):
    first = send(client, delivery()).json()
    assert send(client, delivery(title="Repetido")).json() == first
    assert db.get_blog_post("subir-angliru").title == "Cómo subir el Angliru"
    update = delivery(2, slug="otra", title="Nueva versión", replaces_post_id="p1", replaces_remote_id=first["id"])
    assert send(client, update).json() == first
    # An old delivery must not bring the old text back.
    assert send(client, delivery()).json() == first
    assert [post.title for post in db.list_blog_posts()] == ["Nueva versión"]
    # The same article sent again under another delivery.
    assert send(client, delivery(3, post_id="p2")).json() == first


def test_addresses_are_unique_and_plain(client):
    send(client, delivery())
    assert send(client, delivery(2)).json()["url"].endswith("/blog/subir-angliru-2")
    assert send(client, delivery(3, slug="")).json()["url"].endswith("/blog/como-subir-el-angliru")
    assert send(client, delivery(4, slug="Peña/Año")).json()["url"].endswith("/blog/pena-ano")


def test_production_uses_public_access_and_the_server_token(client, monkeypatch):
    monkeypatch.setenv("SUPABASE_URL", "https://db.example")
    monkeypatch.setenv("SUPABASE_PUBLISHABLE_KEY", "publishable")
    monkeypatch.setenv("CLIMBER_SHARED_KEY_TOKEN", "server-token")
    monkeypatch.setenv("VERCEL_PROJECT_PRODUCTION_URL", "climber.example")
    calls = []

    def request(method, url, *, headers, json, params, timeout):
        calls.append((method, url, headers, json))
        return httpx.Response(200, json={"id": 7, "slug": "subir-angliru"} if json else [])

    monkeypatch.setattr(supabase_db.httpx, "request", request)
    assert send(client, delivery()).json() == {"id": "7", "url": "https://climber.example/blog/subir-angliru"}
    assert client.get("/blog").status_code == 200
    assert client.get("/blog/nada").status_code == 404
    method, url, _, body = calls[0]
    assert (method, url) == ("POST", "https://db.example/rest/v1/rpc/publish_blog_post")
    assert body["server_token"] == "server-token" and body["article"]["post_id"] == "p1"
    assert all("Authorization" not in call[2] for call in calls)
