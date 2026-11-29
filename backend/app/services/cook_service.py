"""Watches probes in active cooks: doneness, food-safety lethality, and notifications.

A probe in a cook is *ready* when its core has reached the pull temperature
AND, if it has a food-safety standard, the required Salmonella log reduction
has been accumulated (services/food_safety.py). Lethality keeps accumulating
through the rest for as long as the probe stays in the cook.
"""
from datetime import datetime, timedelta
from app.timeutil import utcnow
from typing import Optional

from sqlalchemy.orm import Session

from app.database import SessionLocal
from app.models import Cook, CookProbe, Reading
from app.services import food_safety as fs
from app.services.core import AMBIENT, CORE
from app.services.history import bucketed_series
from app.services.prediction import WINDOW_SECONDS, predict

APPROACHING_MARGIN = 10.0  # °F below pull temp
PREDICTION_BUCKET_SECONDS = 30
# Don't credit lethality across gaps in the data (probe dropped out, backend restarted)
MAX_SAMPLE_GAP_SECONDS = 30
LOG_REDUCTION = "log_reduction"  # derived reading stored for charting


def pull_temp(cp: CookProbe) -> float:
    return cp.target_temp - (cp.carryover or 0)


def is_safe(cp: CookProbe) -> bool:
    return not cp.safety_standard or cp.safe_at is not None


def is_ready(cp: CookProbe) -> bool:
    return cp.done_at is not None and is_safe(cp)


def probe_label(cp: CookProbe) -> str:
    """'Turkey · Breast', or just the cook name when the probe has no label."""
    return f"{cp.cook.name} · {cp.label}" if cp.label else cp.cook.name


def active_cook_probe(db: Session, probe_id: int) -> Optional[CookProbe]:
    """The probe's slot in a running cook, if it has one."""
    return db.query(CookProbe).join(Cook).filter(
        CookProbe.probe_id == probe_id,
        CookProbe.removed_at.is_(None),
        Cook.ended_at.is_(None),
    ).first()


def cook_probe_prediction(db: Session, cp: CookProbe) -> dict:
    """Prediction for one probe in an active cook, from its last 30 minutes of readings."""
    now = utcnow()
    start = max(cp.added_at, now - timedelta(seconds=WINDOW_SECONDS))
    points = bucketed_series(db, cp.probe_id, [CORE, AMBIENT], start, None, PREDICTION_BUCKET_SECONDS)
    result = predict(points, pull_temp(cp)).to_dict()
    result["computed_at"] = now.isoformat() + "Z"
    return result


def safety_summary(cp: CookProbe, current_core: Optional[float]) -> Optional[dict]:
    """Log progress and, if not yet safe, how long to hold at the current core temp."""
    if not cp.safety_standard:
        return None
    meta = fs.STANDARDS[cp.safety_standard]
    fraction = cp.lethality or 0.0
    remaining = None
    if current_core is not None and fraction < 1:
        remaining = fs.seconds_to_safe(fraction, cp.safety_standard, current_core, cp.fat_pct)
    return {
        "standard": cp.safety_standard,
        "label": meta["label"],
        "source": meta["source"],
        "log_target": meta["log_target"],
        "log_achieved": fs.log_reduction(fraction, cp.safety_standard),
        "fraction": round(min(1.0, fraction), 4),
        "fat_pct_used": cp.fat_pct or fs.UNKNOWN_FAT,
        "min_lethal_temp": min(fs._table(cp.safety_standard)),
        "seconds_to_safe_at_current": remaining,  # None: current temp gives no lethality
        "danger_zone_seconds": round(cp.danger_zone_seconds or 0),
        "danger_zone_limit_seconds": fs.DANGER_LIMIT_SECONDS,
    }


def _fmt_duration(seconds: float) -> str:
    seconds = round(seconds)
    if seconds < 90:
        return f"{seconds} s"
    if seconds < 5400:
        return f"{round(seconds / 60)} min"
    return f"{seconds / 3600:.1f} h"


class CookService:
    def __init__(self, ws_manager=None):
        self.ws_manager = ws_manager
        # cook_probe_id -> (core temp, timestamp) of the previous packet
        self._last_sample: dict[int, tuple[float, datetime]] = {}

    async def on_readings(self, probe_id: int, readings, ts: Optional[datetime] = None) -> None:
        """Called by the BLE scanner (while the probe is in a cook) with plain values of one packet."""
        core = next((r.value for r in readings if r.sensor_type == CORE and r.value is not None), None)
        if core is None:
            return
        ts = ts or utcnow()

        db = SessionLocal()
        try:
            cp = active_cook_probe(db, probe_id)
            if not cp:
                return

            pull = pull_temp(cp)
            name = probe_label(cp)
            events: list[tuple[str, str]] = []
            was_safe = is_safe(cp)

            # --- integrate over the interval since the previous packet -------------
            prev = self._last_sample.get(cp.id)
            self._last_sample[cp.id] = (core, ts)
            if prev is not None:
                dt = (ts - prev[1]).total_seconds()
                if 0 < dt <= MAX_SAMPLE_GAP_SECONDS:
                    low = min(prev[0], core)  # conservative: the cooler end of the interval
                    if cp.safety_standard and cp.safe_at is None:
                        cp.lethality = fs.add_lethality(cp.lethality or 0.0, cp.safety_standard, low, dt, cp.fat_pct)
                        if cp.lethality >= 1:
                            cp.safe_at = ts
                    # FSIS come-up-time limit: heating through 50-130F should take <= 6 h
                    if cp.done_at is None and fs.DANGER_LOW_F <= low < fs.DANGER_HIGH_F:
                        cp.danger_zone_seconds = (cp.danger_zone_seconds or 0) + dt

            if cp.safety_standard:
                db.add(Reading(
                    probe_id=probe_id, sensor_type=LOG_REDUCTION, timestamp=ts,
                    value=fs.log_reduction(cp.lethality or 0.0, cp.safety_standard),
                ))

            # --- events -------------------------------------------------------------
            if core >= pull and not cp.notified_done:
                cp.notified_done = True
                cp.notified_approaching = True
                cp.done_at = ts
                if is_safe(cp):
                    events.append(("done", f"{name}: pull it! Core is {core:.0f}°F (pull at {pull:.0f}°F)"))
                else:
                    meta = fs.STANDARDS[cp.safety_standard]
                    left = fs.seconds_to_safe(cp.lethality or 0, cp.safety_standard, core, cp.fat_pct)
                    hold = f"about {_fmt_duration(left)} more at {core:.0f}°F" if left else "a little longer"
                    events.append((
                        "holding",
                        f"{name}: reached {pull:.0f}°F, but hold for food safety: "
                        f"{hold} for {meta['log_target']:g}-log Salmonella",
                    ))
            elif core >= pull - APPROACHING_MARGIN and not cp.notified_approaching:
                cp.notified_approaching = True
                events.append(("approaching", f"{name}: almost there, core is {core:.0f}°F (pull at {pull:.0f}°F)"))

            if cp.safety_standard and not was_safe and is_safe(cp) and not cp.notified_safe:
                cp.notified_safe = True
                log = fs.STANDARDS[cp.safety_standard]["log_target"]
                if cp.done_at is not None:
                    events.append(("done", f"{name}: pull it! {log:g}-log Salmonella reduction reached at {core:.0f}°F"))
                else:
                    events.append(("safe", f"{name}: {log:g}-log Salmonella reduction reached; "
                                           f"still cooking to {pull:.0f}°F"))

            if (cp.danger_zone_seconds or 0) > fs.DANGER_LIMIT_SECONDS and not cp.notified_danger:
                cp.notified_danger = True
                events.append(("warning", f"{name}: core has spent over 6 h between 50 and 130°F while heating "
                                          "(FSIS come-up-time limit). Consider raising the heat."))

            db.commit()

            if not events:
                return
            all_done = all(is_ready(p) for p in cp.cook.probes if p.removed_at is None)

            for event, message in events:
                print(f"Cook event [{event}]: {message}")
                if self.ws_manager:
                    await self.ws_manager.broadcast({
                        "type": "cook_event",
                        "event": event,
                        "cook_id": cp.cook_id,
                        "cook_probe_id": cp.id,
                        "probe_id": probe_id,
                        "name": name,
                        "core_temp": core,
                        "pull_temp": pull,
                        "all_done": event == "done" and all_done,
                        "message": message,
                        "timestamp": utcnow().isoformat() + "Z",
                    })
        except Exception as e:
            print(f"Error checking cook for probe {probe_id}: {e}")
            db.rollback()
        finally:
            db.close()
