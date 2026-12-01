"""Import a cook from an "Export data" JSON file into this database.

Core temperature is recomputed from each packet's raw sensors with the current
estimator (services/core.py), and the cook's peak/final stats are recalculated
from it, so after changing the algorithm you can see an old cook as it would be
now. Settings, events and food-safety results are copied as exported.

Each probe is added as its own probe record named "<name> (imported)", so it
can't be confused with a real probe on this server. A cook already imported
(same name and start time) is skipped.

Usage (from backend/):  venv/bin/python scripts/import_cook.py <export.json> [--keep-core]

--keep-core  keep the core values stored at the time instead of recomputing them.
"""
import json
import os
import sys
from datetime import datetime, timezone

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from app.api.cooks import _finalize  # noqa: E402
from app.database import SessionLocal, init_database  # noqa: E402
from app.models import Cook, CookProbe, Probe, Reading  # noqa: E402
from app.services.cook_export import FORMAT, RECOMPUTED  # noqa: E402
from app.services.core import CORE, CORE_POSITION, core_from_readings  # noqa: E402

EVENT_FIELDS = {"pull_temp_reached": "done_at", "safety_target_reached": "safe_at", "probe_removed": "removed_at"}


def _time(s):
    """ISO 8601 (…Z) -> naive UTC, as the database stores it."""
    if s is None:
        return None
    return datetime.fromisoformat(s).astimezone(timezone.utc).replace(tzinfo=None)


def _readings(probe_id: int, table: dict, recompute: bool) -> list[Reading]:
    cols = table["columns"]
    sensors = [c for c in cols if c not in ("t", "elapsed_s", *RECOMPUTED)]
    out = []
    for row in table["rows"]:
        values = {s: v for s, v in zip(cols, row) if s in sensors}
        if recompute:
            had_core = CORE in values
            values.pop(CORE, None)
            values.pop(CORE_POSITION, None)
            est = core_from_readings(values) if had_core else None
            if est is not None:
                values[CORE], values[CORE_POSITION] = est.value, est.position
        ts = _time(row[cols.index("t")])
        out.extend(Reading(probe_id=probe_id, sensor_type=s, value=v, timestamp=ts) for s, v in values.items())
    return out


def import_cook(path: str, recompute: bool = True) -> None:
    with open(path) as f:
        data = json.load(f)
    if data.get("format") != FORMAT:
        sys.exit(f"{path} is not a Probe Monitor cook export")

    init_database()
    db = SessionLocal()
    try:
        c = data["cook"]
        started = _time(c["started_at"])
        if db.query(Cook).filter(Cook.name == c["name"], Cook.started_at == started).first():
            print(f"“{c['name']}” ({c['started_at']}) is already imported; skipping.")
            return

        cook = Cook(name=c["name"], notes=c["notes"], started_at=started, ended_at=_time(c["ended_at"]))
        db.add(cook)
        total = 0
        for p in data["probes"]:
            name = p["probe"]["name"] or f"Probe {p['probe']['id']}"
            probe = Probe(
                mac_address=f"imported:cook-{c['id']}-probe-{p['probe']['id']}-{started:%Y%m%d%H%M%S}",
                name=f"{name} (imported)",
                model=p["probe"]["model"],
                is_active=True,  # the app only shows charts for active probes
                first_seen=started,
                last_seen=started,
            )
            db.add(probe)
            db.flush()

            events = {e["event"]: _time(e["t"]) for e in p["events"]}
            added = events.get("probe_added", started)
            safety = p["safety"]
            cp = CookProbe(
                probe_id=probe.id,
                label=p["label"],
                protein=p["protein"],
                target_temp=p["target_temp"],
                carryover=p["carryover"],
                added_at=added,
                start_temp=p["start_temp"],
                safety_standard=safety["standard"],
                fat_pct=safety["fat_pct"],
                lethality=safety["lethality"],
                danger_zone_seconds=safety["danger_zone_seconds"],
                # an imported cook is history: don't let it fire notifications
                notified_approaching=True,
                notified_done=True,
                notified_safe=True,
                notified_danger=True,
                **{field: events.get(event) for event, field in EVENT_FIELDS.items()},
            )
            cook.probes.append(cp)

            readings = _readings(probe.id, p["readings"], recompute)
            db.add_all(readings)
            db.flush()
            total += len(readings)
            if cook.ended_at or cp.removed_at:
                _finalize(db, cp, cp.removed_at or cook.ended_at)

        db.commit()
        how = "recomputed" if recompute else "as stored"
        print(f"Imported “{cook.name}” as cook {cook.id}: {len(data['probes'])} probe(s), "
              f"{total} readings, core {how}.")
        for cp in cook.probes:
            print(f"  {cp.probe.name}: peak {cp.peak_temp}F, final {cp.final_temp}F")
    finally:
        db.close()


if __name__ == "__main__":
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    if len(args) != 1:
        sys.exit(__doc__)
    import_cook(args[0], recompute="--keep-core" not in sys.argv)
