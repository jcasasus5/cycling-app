"""Public blog, filled by iFlySEO through its signed publishing webhook.

Pages are rendered here, without JavaScript, so search engines read them whole.
static/blog.js shows the same pages inside the app, next to its menu.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import os
import re
import unicodedata
from datetime import datetime, timezone
from html import escape
from types import ModuleType
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Header, HTTPException, Request
from fastapi.responses import HTMLResponse, Response
from pydantic import AwareDatetime, BaseModel, Field, StringConstraints, ValidationError

from app import db, supabase_db
from app.auth import auth_enabled, local_mode
from app.models import BlogPost, BlogPostDetail

router = APIRouter()

Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]
READ = ["GET", "HEAD"]
CACHE = "public, max-age=0, s-maxage=60, stale-while-revalidate=600"
# The blog shares its origin with the app, where the session is stored. Articles
# come from outside, so no script may run here, whatever their HTML contains.
SECURITY = {
    "Content-Security-Policy": (
        "default-src 'none'; img-src 'self' https: data:; style-src 'self' 'unsafe-inline'; "
        "base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
    ),
    "X-Content-Type-Options": "nosniff",
}
MONTHS = (
    "enero febrero marzo abril mayo junio julio agosto septiembre octubre noviembre diciembre"
).split()
TITLE = "Blog de ciclismo indoor y puertos de montaña"
DESCRIPTION = "Consejos de entrenamiento con rodillo, puertos míticos y técnica de subida para ciclistas."


class Verification(BaseModel):
    challenge: Text


class Delivery(BaseModel):
    event: Literal["post.publish"]
    delivery_id: Text
    post_id: Text
    title: Text
    content: Text
    slug: str = ""
    meta_description: str | None = None
    header_image_url: str | None = None
    header_image_alt: str | None = None
    published_at: AwareDatetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    replaces_post_id: str | None = None
    replaces_remote_id: str | None = None


def _store() -> ModuleType:
    if auth_enabled():
        return supabase_db
    if local_mode():
        return db
    raise HTTPException(503, "La base de datos no está configurada.")


def _site_url(request: Request) -> str:
    """One stable address for canonical links, even when opened from another deployment."""
    if domain := os.getenv("VERCEL_PROJECT_PRODUCTION_URL"):
        return f"https://{domain}"
    scheme = "https" if os.getenv("VERCEL") else request.url.scheme
    return f"{scheme}://{request.url.netloc}"


def _slug(text: str) -> str:
    plain = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]+", "-", plain).strip("-")


async def signed_body(request: Request, x_iflyseo_signature: str = Header(default="")) -> bytes:
    secret = os.getenv("IFLYSEO_WEBHOOK_SECRET")
    if not secret:
        raise HTTPException(503, "La conexión con iFlySEO no está configurada.")
    body = await request.body()
    expected = "sha256=" + hmac.new(secret.encode(), body, hashlib.sha256).hexdigest()
    if not hmac.compare_digest(expected.encode(), x_iflyseo_signature.encode()):
        raise HTTPException(401, "Firma no válida.")
    return body


@router.post("/api/iflyseo")
def receive(request: Request, body: bytes = Depends(signed_body)) -> dict[str, str]:
    try:
        payload = json.loads(body)
        if isinstance(payload, dict) and payload.get("event") == "post.verify":
            return {"challenge": Verification.model_validate(payload).challenge}
        delivery = Delivery.model_validate(payload)
    except (ValueError, ValidationError) as exc:
        raise HTTPException(400, "Entrega no válida.") from exc

    image = delivery.header_image_url or ""
    saved = _store().publish_blog_post({
        "delivery_id": delivery.delivery_id,
        "post_id": delivery.post_id,
        "replaces_post_id": delivery.replaces_post_id,
        "replaces_remote_id": delivery.replaces_remote_id,
        "slug": _slug(delivery.slug) or _slug(delivery.title) or "articulo",
        "title": delivery.title,
        "description": (delivery.meta_description or "").strip(),
        "content": delivery.content,
        "image_url": image if image.startswith("https://") else "",
        "image_alt": delivery.header_image_alt or "",
        "published_at": delivery.published_at.astimezone(timezone.utc).isoformat(),
    })
    return {"id": str(saved["id"]), "url": f"{_site_url(request)}/blog/{saved['slug']}"}


@router.api_route("/blog", methods=READ, response_class=HTMLResponse)
def index(request: Request) -> HTMLResponse:
    posts = _store().list_blog_posts()
    cards = "".join(_card(post) for post in posts)
    body = f"""
      <header class="blog-hero page-header">
        <div>
          <span class="eyebrow">Blog</span>
          <h1>Historias y consejos para subir mejor</h1>
          <p>{escape(DESCRIPTION)}</p>
        </div>
      </header>
      {f'<div class="post-cards">{cards}</div>' if cards else '<p class="no-posts">Muy pronto publicaremos aquí los primeros artículos.</p>'}"""
    return _page(f"{_site_url(request)}/blog", TITLE, DESCRIPTION, body)


@router.api_route("/blog/{slug}", methods=READ, response_class=HTMLResponse)
def article(slug: str, request: Request) -> HTMLResponse:
    post = _store().get_blog_post(slug)
    if post is None:
        body = """
      <header class="blog-hero">
        <h1>No encontramos este artículo</h1>
        <p><a href="/blog">Ver todos los artículos</a></p>
      </header>"""
        return _page("", "Artículo no encontrado", "", body, status=404)

    url = f"{_site_url(request)}/blog/{post.slug}"
    body = f"""
      <article>
        <header class="article-header">
          <a class="back" href="/blog">← Todos los artículos</a>
          <h1>{escape(post.title)}</h1>
          {_date(post)}
        </header>
        <div class="article-body">{post.content}</div>
      </article>
      <aside class="try">
        <strong>Tu próxima cima empieza aquí</strong>
        <p>Recorre puertos reales en 3D y deja que el rodillo ponga la pendiente.</p>
        <a class="button" href="/#3d">Explorar puertos 3D</a>
      </aside>"""
    return _page(url, post.title, post.description, body, post=post)


@router.api_route("/sitemap.xml", methods=READ)
def sitemap(request: Request) -> Response:
    site = _site_url(request)
    entries = "".join(
        f"<url><loc>{escape(f'{site}/blog/{post.slug}')}</loc><lastmod>{post.updated_at.isoformat()}</lastmod></url>"
        for post in _store().list_blog_posts()
    )
    return Response(
        '<?xml version="1.0" encoding="UTF-8"?>'
        '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'
        f"<url><loc>{escape(site)}/</loc></url><url><loc>{escape(site)}/blog</loc></url>{entries}</urlset>",
        media_type="application/xml",
        headers={"Cache-Control": CACHE},
    )


@router.api_route("/robots.txt", methods=READ)
def robots(request: Request) -> Response:
    return Response(
        f"User-agent: *\nDisallow: /api/\n\nSitemap: {_site_url(request)}/sitemap.xml\n",
        media_type="text/plain",
    )


def _date(post: BlogPost) -> str:
    day = post.published_at
    return f'<time datetime="{day.date()}">{day.day} de {MONTHS[day.month - 1]} de {day.year}</time>'


def _card(post: BlogPost) -> str:
    image = f'<img src="{escape(post.image_url)}" alt="" loading="lazy" />' if post.image_url else ""
    return f"""
        <a class="post-card" href="/blog/{post.slug}">
          <span class="post-image">{image}</span>
          <span class="post-copy">{_date(post)}<strong>{escape(post.title)}</strong><span>{escape(post.description)}</span></span>
        </a>"""


def _article_data(url: str, post: BlogPostDetail) -> str:
    data = {
        "@context": "https://schema.org",
        "@type": "BlogPosting",
        "headline": post.title,
        "description": post.description,
        "datePublished": post.published_at.isoformat(),
        "dateModified": post.updated_at.isoformat(),
        "mainEntityOfPage": url,
        "author": {"@type": "Organization", "name": "Climber"},
        "publisher": {"@type": "Organization", "name": "Climber"},
        **({"image": post.image_url} if post.image_url else {}),
    }
    # "<" is escaped so a title can never close the script element.
    text = json.dumps(data, ensure_ascii=False).replace("<", "\\u003c")
    return f'<script type="application/ld+json">{text}</script>'


def _page(
    url: str, title: str, description: str, body: str, *, post: BlogPostDetail | None = None, status: int = 200
) -> HTMLResponse:
    head = '<meta name="robots" content="noindex" />'
    if url:
        head = f"""<meta name="description" content="{escape(description)}" />
    <link rel="canonical" href="{escape(url)}" />
    <meta property="og:site_name" content="Climber" />
    <meta property="og:locale" content="es_ES" />
    <meta property="og:type" content="{'article' if post else 'website'}" />
    <meta property="og:title" content="{escape(title)}" />
    <meta property="og:description" content="{escape(description)}" />
    <meta property="og:url" content="{escape(url)}" />"""
    if post:
        if post.image_url:
            head += f"""
    <meta property="og:image" content="{escape(post.image_url)}" />
    <meta name="twitter:card" content="summary_large_image" />"""
        head += "\n    " + _article_data(url, post)
    html = f"""<!doctype html>
<html lang="es">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="theme-color" content="#f4f8f4" />
    <title>{escape(title)} · Climber</title>
    {head}
    <link rel="icon" href="/static/logo.svg" type="image/svg+xml" />
    <link rel="apple-touch-icon" href="/static/apple-touch-icon.png" />
    <link rel="stylesheet" href="/static/blog.css" />
  </head>
  <body class="blog-page">
    <nav class="topbar" aria-label="Principal">
      <a class="brand" href="/"><img src="/static/logo.svg" alt="" width="40" height="40" />Climber</a>
      <a href="/blog">Blog</a>
      <a href="/#3d">Puertos 3D</a>
      <a class="button" href="/">Entrar</a>
    </nav>
    <main class="blog">{body}
    </main>
    <footer>Climber · Indoor cycling studio</footer>
  </body>
</html>"""
    # Errors are not cached: the address may belong to an article published a moment later.
    return HTMLResponse(html, status, {**SECURITY, "Cache-Control": CACHE if status == 200 else "no-store"})
