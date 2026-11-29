from datetime import datetime
from typing import Optional
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, PlainSerializer

# Datetimes are stored as naive UTC; serialize with "Z" so browsers read them as UTC
UtcDatetime = Annotated[
    datetime,
    PlainSerializer(lambda d: d.isoformat() + "Z" if d.tzinfo is None else d.isoformat(), return_type=str),
]


# Probe Schemas
class ProbeBase(BaseModel):
    name: Optional[str] = None
    color: str = "#3B82F6"


class ProbeCreate(ProbeBase):
    mac_address: str


class ProbeUpdate(BaseModel):
    name: Optional[str] = None
    color: Optional[str] = None
    is_active: Optional[bool] = None


class ProbeResponse(ProbeBase):
    id: int
    mac_address: str
    model: str
    is_active: bool
    first_seen: datetime
    last_seen: datetime

    model_config = ConfigDict(from_attributes=True)


# Reading Schemas
class ReadingBase(BaseModel):
    sensor_type: str
    value: Optional[float] = None


class ReadingCreate(ReadingBase):
    probe_id: int


class ReadingResponse(ReadingBase):
    id: int
    probe_id: int
    timestamp: datetime

    model_config = ConfigDict(from_attributes=True)


# WebSocket Message Schemas
class ReadingUpdateMessage(BaseModel):
    type: str = "reading_update"
    probe_id: int
    mac_address: str
    readings: list[dict]
    timestamp: str


# Query Schemas
class ReadingsQuery(BaseModel):
    probe_id: int
    sensor_type: Optional[str] = None
    start_time: Optional[datetime] = None
    end_time: Optional[datetime] = None
    limit: int = 1000


# Cook Schemas
SafetyStandard = Literal["meat", "chicken", "turkey"]


class CookProbeCreate(BaseModel):
    probe_id: int
    label: Optional[str] = Field(None, max_length=50)
    protein: Optional[str] = None
    target_temp: float = Field(..., gt=32, lt=500)
    carryover: float = Field(0, ge=0)
    safety_standard: Optional[SafetyStandard] = None
    fat_pct: Optional[int] = Field(None, ge=1, le=12)


class CookProbeUpdate(BaseModel):
    label: Optional[str] = Field(None, max_length=50)
    protein: Optional[str] = None
    target_temp: Optional[float] = Field(None, gt=32, lt=500)
    carryover: Optional[float] = Field(None, ge=0)
    safety_standard: Optional[SafetyStandard] = None
    fat_pct: Optional[int] = Field(None, ge=1, le=12)


class CookCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=100)
    notes: Optional[str] = None
    probes: list[CookProbeCreate] = Field(..., min_length=1)


class CookUpdate(BaseModel):
    name: Optional[str] = Field(None, min_length=1, max_length=100)
    notes: Optional[str] = None


class CookProbeResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    cook_id: int
    probe_id: int
    label: Optional[str]
    protein: Optional[str]
    target_temp: float
    carryover: float
    pull_temp: Optional[float] = None
    added_at: UtcDatetime
    removed_at: Optional[UtcDatetime]
    done_at: Optional[UtcDatetime]
    start_temp: Optional[float]
    final_temp: Optional[float]
    peak_temp: Optional[float]
    avg_ambient_temp: Optional[float]
    prediction: Optional[dict] = None
    safety_standard: Optional[str] = None
    fat_pct: Optional[int] = None
    safe_at: Optional[UtcDatetime] = None
    danger_zone_seconds: Optional[float] = None
    safety: Optional[dict] = None  # computed: log progress, hold time remaining
    ready: bool = False            # pull temp reached and (no standard or safe)


class CookResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    notes: Optional[str]
    started_at: UtcDatetime
    ended_at: Optional[UtcDatetime]
    probes: list[CookProbeResponse]
