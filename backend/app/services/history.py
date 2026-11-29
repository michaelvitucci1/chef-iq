"""Time-bucketed reading series, shared by charts and cook prediction."""
from datetime import datetime
from typing import Iterable, Optional

from sqlalchemy import Integer, cast, func
from sqlalchemy.orm import Session

from app.models import Reading


def bucketed_series(
    db: Session,
    probe_id: int,
    sensors: Iterable[str],
    start: datetime,
    end: Optional[datetime],
    bucket_seconds: int,
) -> list[dict]:
    """
    Average readings into fixed time buckets.

    Returns rows sorted by time: [{"t": epoch_ms, "<sensor>": avg, ...}].
    Timestamps are stored as naive UTC; SQLite's strftime('%s') treats them as UTC.
    """
    epoch = cast(func.strftime("%s", Reading.timestamp), Integer)
    bucket = (epoch / bucket_seconds).label("bucket")

    query = db.query(
        bucket,
        Reading.sensor_type,
        func.avg(Reading.value).label("avg_value"),
    ).filter(
        Reading.probe_id == probe_id,
        Reading.sensor_type.in_(list(sensors)),
        Reading.timestamp >= start,
        Reading.value.isnot(None),
    )
    if end is not None:
        query = query.filter(Reading.timestamp <= end)

    rows = query.group_by(bucket, Reading.sensor_type).order_by(bucket).all()

    points: dict[int, dict] = {}
    for b, sensor_type, avg_value in rows:
        t = int(b) * bucket_seconds * 1000
        points.setdefault(t, {"t": t})[sensor_type] = round(avg_value, 2)
    return [points[t] for t in sorted(points)]
