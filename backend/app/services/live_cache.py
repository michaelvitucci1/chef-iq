"""In-memory latest value of every sensor per probe.

Readings are only written to the database while a probe is in a running cook,
so the database can't answer "what is this probe reading right now?". The
scanner updates this cache on every packet; it's lost on restart, which is fine
because probes re-broadcast every few seconds.
"""
from datetime import datetime
from typing import Optional

# probe_id -> sensor_type -> (value, timestamp as naive UTC)
_latest: dict[int, dict[str, tuple[Optional[float], datetime]]] = {}


def update(probe_id: int, values: dict[str, Optional[float]], ts: datetime) -> None:
    probe = _latest.setdefault(probe_id, {})
    for sensor, value in values.items():
        probe[sensor] = (value, ts)


def get(probe_id: int, sensor: str) -> Optional[tuple[Optional[float], datetime]]:
    return _latest.get(probe_id, {}).get(sensor)


def snapshot() -> dict[int, dict[str, tuple[Optional[float], datetime]]]:
    return {pid: dict(sensors) for pid, sensors in _latest.items()}
