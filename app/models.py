from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator


ActivityStatus = Literal["completed", "partial"]


class RouteSegmentBase(BaseModel):
    start_km: float = Field(ge=0)
    end_km: float = Field(gt=0)
    grade_percent: float
    start_altitude_m: float
    end_altitude_m: float


class RouteSegment(RouteSegmentBase):
    id: int
    route_id: int


class RouteBase(BaseModel):
    name: str = Field(min_length=1)
    distance_km: float = Field(gt=0)
    elevation_gain_m: float = Field(ge=0)
    start_altitude_m: float
    end_altitude_m: float
    avg_grade_percent: float
    max_grade_percent: float
    original_image_path: str | None = None


class RouteCreate(RouteBase):
    segments: list[RouteSegmentBase] = Field(min_length=1)


class Route(RouteBase):
    is_public: bool = False
    id: int
    created_at: str
    is_owner: bool = True


class RouteWithSegments(Route):
    segments: list[RouteSegment]


class ActivitySampleBase(BaseModel):
    timestamp_ms: int
    elapsed_seconds: int
    km: float
    speed_kph: float
    cadence_rpm: int
    power_w: int
    grade_percent: float
    altitude_m: float
    paused: bool


class ActivitySample(ActivitySampleBase):
    id: int
    activity_id: int


class ActivityCreate(BaseModel):
    route_id: int
    started_at: str
    ended_at: str
    status: ActivityStatus
    active_seconds: int
    total_seconds: int
    distance_km: float
    avg_power_w: int
    max_power_w: int
    avg_cadence_rpm: int
    avg_speed_kph: float
    completed_elevation_m: float
    samples: list[ActivitySampleBase] = Field(min_length=1)


class Activity(BaseModel):
    id: int
    route_id: int | None
    route_name: str
    started_at: str
    ended_at: str
    status: ActivityStatus
    active_seconds: int
    total_seconds: int
    distance_km: float
    avg_power_w: int
    max_power_w: int
    avg_cadence_rpm: int
    avg_speed_kph: float
    completed_elevation_m: float
    strava_upload_id: str = ""
    strava_activity_id: str = ""
    strava_status: str = ""
    strava_error: str = ""


class ActivityDetail(BaseModel):
    activity: Activity
    samples: list[ActivitySample]


class RideEffort(BaseModel):
    activity_id: int
    route_name: str
    ended_ms: int
    minutes: int
    power_w: int
    ftp_w: int


class ClimbRecord(BaseModel):
    place: int
    activity_id: int
    name: str
    is_me: bool
    seconds: float
    finished_on: str


class ClimbGhost(BaseModel):
    """Clock, position and cadence at the start of every recorded second."""

    seconds: float
    times: list[float]
    meters: list[float]
    cadence: list[int]


class StravaConnection(BaseModel):
    configured: bool
    connected: bool
    athlete_id: str = ""
    athlete_name: str = ""
    connected_at: str = ""


class StravaAuthorization(BaseModel):
    authorization_url: str
    state: str


class StravaOAuthCallback(BaseModel):
    code: str = Field(min_length=1)
    state: str = Field(min_length=1)


class RideSettings(BaseModel):
    bike_weight_kg: float = Field(default=9, ge=1, le=80)
    trainer_difficulty: int = Field(default=100, ge=0, le=100)
    trainer_max_grade: float = Field(default=0, ge=0, le=50)
    trainer_descent_limit: float = Field(default=0, ge=0, le=50)


class AppSettings(RideSettings):
    can_manage_import_key: bool = False
    display_name: str = ""
    openai_api_key: str = ""
    openai_api_key_configured: bool = False
    enable_negative_grades: bool = True
    rider_weight_kg: float = Field(default=75, ge=20, le=300)
    ftp_w: int = Field(default=0, ge=0)
    ftp_updated_at: str = ""
    ftp_method: str = ""
    ftp_test_history: list[dict[str, Any]] = Field(default_factory=list)


class AppSettingsUpdate(RideSettings):
    openai_api_key: str = ""
    clear_openai_api_key: bool = False
    # Tabs opened before this setting existed don't send it: None keeps the name.
    display_name: str | None = Field(default=None, max_length=24)
    enable_negative_grades: bool = True
    rider_weight_kg: float = Field(default=75, ge=20, le=300)
    ftp_w: int = Field(default=0, ge=0)
    ftp_updated_at: str = ""
    ftp_method: str = ""
    ftp_test_history: list[dict[str, Any]] = Field(default_factory=list)

    @field_validator("display_name")
    @classmethod
    def printable_name(cls, value: str | None) -> str | None:
        if value is None:
            return None
        if any(not char.isprintable() for char in value):
            raise ValueError("El nombre contiene caracteres no válidos.")
        return " ".join(value.split())


class ImportResult(BaseModel):
    draft: RouteCreate
    image_path: str


class BlogPost(BaseModel):
    id: int
    slug: str
    title: str
    description: str
    image_url: str
    image_alt: str
    published_at: datetime
    updated_at: datetime


class BlogPostDetail(BlogPost):
    content: str
