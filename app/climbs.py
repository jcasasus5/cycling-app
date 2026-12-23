"""Fixed climbs use a private, segment-free route as the activity foreign key.

The catalog preview path identifies the climb independently of user route names.
The public route editor cannot create or change these references.
"""

import json
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException
from pydantic import Field

from app import db, supabase_db
from app.auth import AuthContext, auth_enabled, require_user
from app.models import ClimbGhost, ClimbRecord, Route, RouteCreate, RouteSegmentBase

router = APIRouter()
LAB = Path(__file__).resolve().parents[1] / "static" / "lab"
_ENTRIES = json.loads((LAB / "catalog.json").read_text(encoding="utf-8"))
CATALOG = {item["id"]: f"{item['name']} desde {item['from']}" for item in _ENTRIES}
LENGTHS = {item["id"]: item["stats"]["distance_km"] for item in _ENTRIES}
COVERS = {key: f"/static/lab/assets/{key}-preview.jpg" for key in CATALOG}


class FixedClimb(RouteCreate):
    segments: list[RouteSegmentBase] = Field(default_factory=list, max_length=0)


def require_editable(route: Route | RouteCreate) -> None:
    if route.original_image_path in COVERS.values():
        raise HTTPException(409, "Los puertos 3D son recorridos fijos.")


@router.post("/api/climbs/{key}", response_model=Route)
def activity_route(key: str, auth: AuthContext = Depends(require_user)) -> Route:
    if key not in CATALOG:
        raise HTTPException(404, "Puerto no encontrado.")
    routes = supabase_db.list_routes(auth) if auth_enabled() else db.list_routes()
    for route in routes:
        if route.is_owner and route.original_image_path == COVERS[key]:
            return route

    path = LAB / f"{key}.json"
    points = json.loads(path.read_text())
    heights = [p[2] for p in points]
    distance = (len(points) - 1) / 200
    draft = FixedClimb(
        name=f"{CATALOG[key]} · 3D",
        original_image_path=COVERS[key],
        distance_km=distance,
        start_altitude_m=heights[0],
        end_altitude_m=heights[-1],
        elevation_gain_m=sum(max(0, b - a) for a, b in zip(heights, heights[1:])),
        avg_grade_percent=(heights[-1] - heights[0]) / (10 * distance),
        max_grade_percent=max(p[3] for p in points),
    )
    return (
        supabase_db.create_route(auth, draft)
        if auth_enabled()
        else db.create_route(draft)
    )


def _climb(key: str) -> tuple[str, float]:
    """Identity and real length: the rider's own copy of the route isn't trusted."""
    if key not in COVERS:
        raise HTTPException(404, "Puerto no encontrado.")
    return COVERS[key], LENGTHS[key]


@router.get("/api/climbs/{key}/leaderboard", response_model=list[ClimbRecord])
def leaderboard(key: str, auth: AuthContext = Depends(require_user)) -> list[ClimbRecord]:
    climb = _climb(key)
    return supabase_db.climb_leaderboard(auth, *climb) if auth_enabled() else db.climb_leaderboard(*climb)


@router.get("/api/climbs/{key}/ghosts/{activity_id}", response_model=ClimbGhost)
def ghost(key: str, activity_id: int, auth: AuthContext = Depends(require_user)) -> ClimbGhost:
    climb = _climb(key)
    found = (
        supabase_db.climb_ghost(auth, *climb, activity_id)
        if auth_enabled()
        else db.climb_ghost(*climb, activity_id)
    )
    if found is None:
        raise HTTPException(404, "Ese tiempo ya no está en la clasificación.")
    return found
