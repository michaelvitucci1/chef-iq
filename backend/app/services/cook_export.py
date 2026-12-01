"""Full-resolution export of one cook, for offline analysis.

Charts average readings into time buckets; this keeps every stored packet so
short events (a spike, a dropout) survive. Each probe in the cook gets a table
with one row per packet and one column per sensor, plus the core estimate
recomputed from that packet's raw sensors, with the method and heating/cooling
mode the estimator used.
"""
from datetime import datetime
from typing import Optional

from sqlalchemy.orm import Session

from app.models import Cook, CookProbe, Reading
from app.services import core as core_algo
from app.services.cook_service import pull_temp
from app.timeutil import utcnow

FORMAT = "probe-monitor-cook-export"
FORMAT_VERSION = 1

# Known sensors first, in a readable order; anything else follows alphabetically
SENSOR_ORDER = [
    *core_algo.TIP_KEYS,
    core_algo.AMBIENT,
    core_algo.FOOD,
    core_algo.CORE,
    core_algo.CORE_POSITION,
]
RECOMPUTED = ["calc_core", "calc_position", "calc_method", "calc_mode", "calc_sensors_in_meat"]

ABOUT = (
    "Temperatures are °F. Times are UTC (ISO 8601); elapsed_s counts from the cook's start. "
    "Each row is one Bluetooth packet as stored; null means that sensor wasn't in the packet. "
    "core_temperature/core_position were computed live when the packet arrived; the calc_* "
    "columns recompute them now from the same packet with the algorithm in core_algorithm. "
    "calc_mode 'heating' takes the coldest point along the probe, 'cooling' the hottest. "
    "Positions run 1.0 (tip 1, at the point) to 4.0 (tip 4, nearest the handle)."
)


def _iso(dt: Optional[datetime]) -> Optional[str]:
    return dt.isoformat(timespec="milliseconds") + "Z" if dt else None


def _algorithm() -> dict:
    return {
        "air_gap_fraction": core_algo.AIR_GAP_FRACTION,
        "min_gradient_f": core_algo.MIN_GRADIENT_F,
        "max_extrapolation_f": core_algo.MAX_EXTRAPOLATION_F,
        "max_extrapolation_spread": core_algo.MAX_EXTRAPOLATION_SPREAD,
        "cooling_margin_f": core_algo.COOLING_MARGIN_F,
    }


def _events(cook: Cook, cp: CookProbe) -> list[dict]:
    events = [
        (cp.added_at, "probe_added"),
        (cp.done_at, "pull_temp_reached"),
        (cp.safe_at, "safety_target_reached"),
        (cp.removed_at, "probe_removed"),
        (cook.ended_at, "cook_ended"),
    ]
    return [{"t": _iso(t), "event": name} for t, name in sorted((e for e in events if e[0]), key=lambda e: e[0])]


def _table(db: Session, cook: Cook, cp: CookProbe, end: datetime) -> dict:
    """Pivot the probe's readings in its cook window into one row per packet."""
    rows = db.query(Reading.timestamp, Reading.sensor_type, Reading.value).filter(
        Reading.probe_id == cp.probe_id,
        Reading.timestamp >= cp.added_at,
        Reading.timestamp <= end,
    ).order_by(Reading.timestamp, Reading.id)

    # The scanner gives every reading in a packet the same timestamp
    packets: dict[datetime, dict] = {}
    for ts, sensor, value in rows:
        packets.setdefault(ts, {})[sensor] = value

    seen = {s for values in packets.values() for s in values}
    sensors = [s for s in SENSOR_ORDER if s in seen] + sorted(seen - set(SENSOR_ORDER))
    columns = ["t", "elapsed_s", *sensors, *RECOMPUTED]

    table = []
    for ts, values in packets.items():
        calc = [None] * len(RECOMPUTED)
        if any(values.get(k) is not None for k in core_algo.TIP_KEYS):
            est = core_algo.core_from_readings(values)
            if est is not None:
                calc = [est.value, est.position, est.method, est.mode, est.sensors_in_meat]
        elapsed = round((ts - cook.started_at).total_seconds(), 1)
        table.append([_iso(ts), elapsed, *(values.get(s) for s in sensors), *calc])

    return {"columns": columns, "rows": table}


def export_cook(db: Session, cook: Cook) -> dict:
    now = utcnow()
    probes = []
    for cp in cook.probes:
        end = cp.removed_at or cook.ended_at or now
        probes.append({
            "cook_probe_id": cp.id,
            "probe": {"id": cp.probe_id, "name": cp.probe.name, "model": cp.probe.model},
            "label": cp.label,
            "protein": cp.protein,
            "target_temp": cp.target_temp,
            "carryover": cp.carryover,
            "pull_temp": pull_temp(cp),
            "start_temp": cp.start_temp,
            "peak_temp": cp.peak_temp,
            "final_temp": cp.final_temp,
            "avg_ambient_temp": cp.avg_ambient_temp,
            "safety": {
                "standard": cp.safety_standard,
                "fat_pct": cp.fat_pct,
                "lethality": cp.lethality,
                "danger_zone_seconds": cp.danger_zone_seconds,
            },
            "events": _events(cook, cp),
            "readings": _table(db, cook, cp, end),
        })

    return {
        "format": FORMAT,
        "format_version": FORMAT_VERSION,
        "exported_at": _iso(now),
        "about": ABOUT,
        "core_algorithm": _algorithm(),
        "cook": {
            "id": cook.id,
            "name": cook.name,
            "notes": cook.notes,
            "started_at": _iso(cook.started_at),
            "ended_at": _iso(cook.ended_at),
        },
        "probes": probes,
    }
