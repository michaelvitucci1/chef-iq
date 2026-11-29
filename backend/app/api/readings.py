"""Readings (historical temperature data) API endpoints."""
import math
from datetime import datetime, timedelta
from app.timeutil import utcnow
from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.orm import Session
from sqlalchemy import and_, func

from app.database import get_db
from app.models import CookProbe, Reading, Probe
from app.services import live_cache
from app.services.history import bucketed_series
from app.schemas import ReadingResponse

router = APIRouter()


@router.get("", response_model=List[ReadingResponse])
def get_readings(
    probe_id: int = Query(..., description="Probe ID"),
    sensor_type: Optional[str] = Query(None, description="Sensor type (e.g., 'food_temperature')"),
    start_time: Optional[datetime] = Query(None, description="Start time (ISO format)"),
    end_time: Optional[datetime] = Query(None, description="End time (ISO format)"),
    limit: int = Query(1000, le=10000, description="Maximum number of readings"),
    db: Session = Depends(get_db)
):
    """
    Get historical readings for a probe.

    Args:
        probe_id: Probe ID
        sensor_type: Optional sensor type filter
        start_time: Optional start time filter
        end_time: Optional end time filter
        limit: Maximum number of readings to return
        db: Database session

    Returns:
        List of reading objects
    """
    # Verify probe exists
    probe = db.query(Probe).filter(Probe.id == probe_id).first()
    if not probe:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Probe with ID {probe_id} not found"
        )

    # Build query
    query = db.query(Reading).filter(Reading.probe_id == probe_id)

    # Apply filters
    if sensor_type:
        query = query.filter(Reading.sensor_type == sensor_type)

    if start_time:
        query = query.filter(Reading.timestamp >= start_time)

    if end_time:
        query = query.filter(Reading.timestamp <= end_time)

    # Order by timestamp descending (most recent first) and limit
    readings = query.order_by(Reading.timestamp.desc()).limit(limit).all()

    # Reverse to get chronological order
    readings.reverse()

    return readings


@router.get("/latest")
def get_latest_readings(
    probe_id: Optional[int] = Query(None, description="Probe ID (if omitted, returns for all probes)"),
    db: Session = Depends(get_db)
):
    """
    Get the most recent value of each sensor for a probe (or all probes),
    no matter how old it is. The frontend uses the timestamp to decide
    whether the probe is live or stale.

    Returns:
        Dictionary mapping probe_id -> sensor_type -> {value, timestamp}
    """
    if probe_id:
        probe = db.query(Probe).filter(Probe.id == probe_id).first()
        if not probe:
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=f"Probe with ID {probe_id} not found"
            )

    # Latest timestamp per (probe, sensor), served by idx_probe_sensor_time
    latest = db.query(
        Reading.probe_id,
        Reading.sensor_type,
        func.max(Reading.timestamp).label("max_ts"),
    )
    if probe_id:
        latest = latest.filter(Reading.probe_id == probe_id)
    latest = latest.group_by(Reading.probe_id, Reading.sensor_type).subquery()

    rows = db.query(Reading).join(
        latest,
        and_(
            Reading.probe_id == latest.c.probe_id,
            Reading.sensor_type == latest.c.sensor_type,
            Reading.timestamp == latest.c.max_ts,
        ),
    ).all()

    result: dict = {}
    newest: dict = {}
    for reading in rows:
        newest.setdefault(reading.probe_id, {})[reading.sensor_type] = (reading.value, reading.timestamp)
    # Readings are only stored during cooks; the scanner's in-memory cache has
    # the true latest packet for every probe heard since the backend started
    for pid, sensors in live_cache.snapshot().items():
        if probe_id and pid != probe_id:
            continue
        for sensor, (value, ts) in sensors.items():
            current = newest.setdefault(pid, {}).get(sensor)
            if current is None or ts > current[1]:
                newest[pid][sensor] = (value, ts)

    for pid, sensors in newest.items():
        for sensor, (value, ts) in sensors.items():
            result.setdefault(pid, {})[sensor] = {"value": value, "timestamp": ts.isoformat() + "Z"}
    return result


@router.get("/history")
def get_reading_history(
    probe_id: int = Query(..., description="Probe ID"),
    hours: float = Query(1, gt=0, le=168, description="How far back to look"),
    sensors: str = Query(
        "core_temperature,ambient_temperature",
        description="Comma-separated sensor types",
    ),
    max_points: int = Query(400, ge=10, le=2000, description="Approximate points per sensor"),
    cook_probe_id: Optional[int] = Query(
        None, description="Use this probe's time in a cook (added → removed/ended) instead of `hours`"
    ),
    db: Session = Depends(get_db)
):
    """
    Downsampled history for charting.

    Readings are grouped into fixed time buckets (sized so each sensor has
    roughly max_points points) and averaged, so a 24h chart doesn't ship
    hundreds of thousands of rows to the browser.

    Returns:
        {"bucket_seconds": int, "points": [{"t": epoch_ms, "<sensor>": value, ...}]}
    """
    probe = db.query(Probe).filter(Probe.id == probe_id).first()
    if not probe:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Probe with ID {probe_id} not found"
        )

    sensor_list = [s.strip() for s in sensors.split(",") if s.strip()]

    end = None
    if cook_probe_id is not None:
        cp = db.query(CookProbe).filter(
            CookProbe.id == cook_probe_id, CookProbe.probe_id == probe_id
        ).first()
        if not cp:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"Cook probe {cook_probe_id} not found")
        start, end = cp.added_at, cp.removed_at or cp.cook.ended_at
        span = ((end or utcnow()) - start).total_seconds()
    else:
        span = hours * 3600
        start = utcnow() - timedelta(hours=hours)

    bucket_seconds = max(1, math.ceil(span / max_points))
    points = bucketed_series(db, probe_id, sensor_list, start, end, bucket_seconds)
    for p in points:
        for k, v in p.items():
            if k != "t":
                p[k] = round(v, 1)

    return {
        "bucket_seconds": bucket_seconds,
        "points": points,
    }


@router.get("/stats")
def get_reading_stats(
    probe_id: int = Query(..., description="Probe ID"),
    sensor_type: str = Query(..., description="Sensor type"),
    hours: int = Query(24, le=168, description="Number of hours to analyze"),
    db: Session = Depends(get_db)
):
    """
    Get statistics for a sensor over a time period.

    Args:
        probe_id: Probe ID
        sensor_type: Sensor type
        hours: Number of hours to analyze (max 168 = 1 week)
        db: Database session

    Returns:
        Statistics (min, max, avg, count)
    """
    # Verify probe exists
    probe = db.query(Probe).filter(Probe.id == probe_id).first()
    if not probe:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Probe with ID {probe_id} not found"
        )

    # Calculate time range
    end_time = utcnow()
    start_time = end_time - timedelta(hours=hours)

    # Get readings
    readings = db.query(Reading).filter(
        and_(
            Reading.probe_id == probe_id,
            Reading.sensor_type == sensor_type,
            Reading.timestamp >= start_time,
            Reading.timestamp <= end_time,
            Reading.value != None
        )
    ).all()

    if not readings:
        return {
            "probe_id": probe_id,
            "sensor_type": sensor_type,
            "hours": hours,
            "count": 0,
            "min": None,
            "max": None,
            "avg": None
        }

    values = [r.value for r in readings if r.value is not None]

    return {
        "probe_id": probe_id,
        "sensor_type": sensor_type,
        "hours": hours,
        "count": len(values),
        "min": min(values),
        "max": max(values),
        "avg": sum(values) / len(values)
    }
