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
from app.models import Route, RouteCreate, RouteSegmentBase

router = APIRouter()
CATALOG = {
    "angliru": "Angliru desde La Vega",
    "portalet": "Portalet desde Laruns",
    "navafria": "Navafría desde Lozoya",
    "morcuera": "La Morcuera desde Miraflores de la Sierra",
    "navacerrada": "Navacerrada desde Collado Villalba",
    "aubisque": "Aubisque desde Laruns",
    "blanque": "Marie Blanque desde Escot",
}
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

    path = Path(__file__).resolve().parents[1] / "static" / "lab" / f"{key}.json"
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
