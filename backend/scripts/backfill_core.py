"""One-time backfill: compute core_temperature/core_position for stored packets.

Older readings in a packet don't share one exact timestamp (each got its own
clock read), so they're grouped by probe and 0.1 s window. Packets that already
have a core reading are skipped, so this is safe to re-run.

Usage (from backend/):  venv/bin/python scripts/backfill_core.py [--recompute]
        Docker:            docker compose exec backend python scripts/backfill_core.py --recompute

--recompute deletes existing core readings first (after changing the algorithm),
then recalculates the peak/final stats of finished cooks from the new values.
"""
import os
import sys
from collections import defaultdict

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from app.api.cooks import _finalize  # noqa: E402
from app.database import SessionLocal  # noqa: E402
from app.models import Cook, CookProbe, Reading  # noqa: E402
from app.services.core import CORE, CORE_POSITION, TIP_KEYS, core_from_readings  # noqa: E402

BATCH = 5000


def main() -> None:
    db = SessionLocal()
    try:
        if "--recompute" in sys.argv:
            n = db.query(Reading).filter(Reading.sensor_type.in_([CORE, CORE_POSITION])).delete(
                synchronize_session=False
            )
            db.commit()
            print(f"Deleted {n} existing core readings.")

        packets: dict[tuple, dict] = defaultdict(dict)
        times: dict[tuple, object] = {}
        q = db.query(Reading.probe_id, Reading.sensor_type, Reading.value, Reading.timestamp)
        for probe_id, sensor, value, ts in q.yield_per(BATCH):
            key = (probe_id, ts.replace(microsecond=ts.microsecond // 100_000 * 100_000))
            packets[key][sensor] = value
            times.setdefault(key, ts)

        new = []
        for key, values in packets.items():
            if CORE in values or not any(k in values for k in TIP_KEYS):
                continue
            core = core_from_readings(values)
            if core is None:
                continue
            for sensor, v in ((CORE, core.value), (CORE_POSITION, core.position)):
                new.append(Reading(probe_id=key[0], sensor_type=sensor, value=v, timestamp=times[key]))

        for i in range(0, len(new), BATCH):
            db.add_all(new[i:i + BATCH])
            db.commit()
        print(f"Scanned {len(packets)} packets; added {len(new) // 2} core estimates.")

        if "--recompute" in sys.argv:
            # Stats of running cooks are computed live; freeze the finished ones again
            done = db.query(CookProbe).join(Cook).filter(
                (CookProbe.removed_at.isnot(None)) | (Cook.ended_at.isnot(None))
            ).all()
            for cp in done:
                _finalize(db, cp, cp.removed_at or cp.cook.ended_at)
            db.commit()
            print(f"Recalculated stats for {len(done)} finished cook probe(s).")
    finally:
        db.close()


if __name__ == "__main__":
    main()
