"""Serve the fixed Grimone recording without exposing expiring redirects."""

import re

import httpx
from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import Response

router = APIRouter()
SOURCE = "https://github.com/jcasasus5/cycling-app/releases/download/lab-grimone-v1/grimone.mp4"
SIZE = 1068985674
WINDOW = 3 * 1024 * 1024


def window(value: str) -> tuple[int, int]:
    match = re.fullmatch(r"bytes=([0-9]{0,15})-([0-9]{0,15})", value.strip())
    if not match or not any(match.groups()):
        raise ValueError
    left, right = match.groups()
    start = int(left) if left else max(0, SIZE - int(right))
    end = min(int(right), SIZE - 1) if left and right else SIZE - 1
    if start > end:
        raise ValueError
    return start, min(end, start + WINDOW - 1)


async def read_window(start: int, end: int) -> bytes:
    headers = {"Range": f"bytes={start}-{end}", "Accept-Encoding": "identity"}
    expected = f"bytes {start}-{end}/{SIZE}"
    async with httpx.AsyncClient(follow_redirects=True, timeout=15) as client:
        async with client.stream("GET", SOURCE, headers=headers) as upstream:
            if (
                upstream.status_code != 206
                or upstream.headers.get("content-range") != expected
            ):
                raise HTTPException(502, "Tramo de vídeo no disponible")
            data = await upstream.aread()
            if len(data) != end - start + 1:
                raise HTTPException(502, "Tramo de vídeo incompleto")
            return data


@router.api_route(
    "/api/lab/grimone.mp4", methods=["GET", "HEAD"], include_in_schema=False
)
async def video(request: Request):
    headers = {
        "Accept-Ranges": "bytes",
        "Content-Type": "video/mp4",
        "Content-Disposition": "inline",
        "Cache-Control": "private, no-store",
    }
    if request.method == "HEAD":
        return Response(headers={**headers, "Content-Length": str(SIZE)})
    try:
        start, end = window(request.headers.get("range", "bytes=0-"))
    except ValueError:
        return Response(
            status_code=416, headers={**headers, "Content-Range": f"bytes */{SIZE}"}
        )
    try:
        data = await read_window(start, end)
    except httpx.HTTPError as error:
        raise HTTPException(502, "No se pudo leer el vídeo") from error
    headers["Content-Range"] = f"bytes {start}-{end}/{SIZE}"
    return Response(data, status_code=206, headers=headers)
