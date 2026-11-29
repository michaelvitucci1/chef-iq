"""Cook-time prediction using Newton's law of heating.

Food warms at a rate proportional to the gap between the cooking environment
and the food:

    dT/dt = k * (T_ambient - T_food)

We estimate k from recent readings (least squares on observed rate vs. gap),
then solve for the time until T_food reaches the pull temperature, assuming
ambient holds at its recent average:

    t = ln((Ta - T0) / (Ta - Tpull)) / k

Because the gap shrinks as the food heats, the rise naturally slows down near
the end, which a straight-line projection misses. Estimating k from a rolling
window also lets the model adapt if the grill temperature changes.
"""
import math
from dataclasses import dataclass, asdict
from typing import Optional

# Predictions run on the estimated true core (see services/core.py)
from app.services.core import AMBIENT, CORE

WINDOW_SECONDS = 30 * 60   # look at the last 30 minutes
MIN_SPAN_SECONDS = 5 * 60  # need at least 5 minutes of data
LAG_POINTS = 4             # rate measured across 4 buckets (~2 min) to smooth noise
STALL_RATE = 0.05          # °F/min; below this the cook is "not rising"
MAX_ETA_SECONDS = 24 * 3600


@dataclass
class Prediction:
    status: str                        # collecting | estimating | stalled | ambient_too_low | done
    message: str
    eta_seconds: Optional[float] = None
    confidence: Optional[str] = None   # low | medium | high
    rate_per_min: Optional[float] = None
    food_temp: Optional[float] = None
    ambient_temp: Optional[float] = None
    k_per_min: Optional[float] = None

    def to_dict(self) -> dict:
        return asdict(self)


def _fmt_rate(rate: float) -> str:
    return f"{rate:+.2f}°F/min"


def predict(points: list[dict], pull_temp: float) -> Prediction:
    """
    Args:
        points: bucketed series [{"t": epoch_ms, "food_temperature": .., "ambient_temperature": ..}],
                sorted by time, covering roughly the last WINDOW_SECONDS of the cook.
        pull_temp: food temperature at which the cook is "done" (pull from heat).
    """
    pts = [p for p in points if CORE in p and AMBIENT in p]
    if not pts:
        return Prediction("collecting", "Waiting for readings…")

    food_now = pts[-1][CORE]
    ambient_now = pts[-1][AMBIENT]
    base = Prediction("collecting", "", food_temp=round(food_now, 1), ambient_temp=round(ambient_now, 1))

    if food_now >= pull_temp:
        base.status, base.message, base.eta_seconds = "done", "Pull temperature reached", 0
        return base

    span = (pts[-1]["t"] - pts[0]["t"]) / 1000
    if span < MIN_SPAN_SECONDS or len(pts) <= LAG_POINTS + 2:
        remaining = max(0, MIN_SPAN_SECONDS - span)
        base.message = f"Collecting data — estimate in about {math.ceil(remaining / 60) or 1} min"
        return base

    # Rate of rise over the last ~10 minutes (for display and stall detection)
    recent = [p for p in pts if p["t"] >= pts[-1]["t"] - 10 * 60 * 1000]
    recent_span_min = (recent[-1]["t"] - recent[0]["t"]) / 60000
    rate = (recent[-1][CORE] - recent[0][CORE]) / recent_span_min if recent_span_min > 0 else 0.0
    base.rate_per_min = round(rate, 3)

    # Ambient the food will "see" from here on: average of the recent window
    ambient = sum(p[AMBIENT] for p in recent) / len(recent)

    if ambient <= pull_temp + 1:
        base.status = "ambient_too_low"
        base.message = (
            f"Cooking temp ({ambient:.0f}°F) is at or below the pull temp — "
            "the food can't get there unless the heat goes up"
        )
        return base

    # Least-squares fit of rate = k * gap (through the origin)
    sxy = sxx = 0.0
    samples = []
    for i in range(len(pts) - LAG_POINTS):
        a, b = pts[i], pts[i + LAG_POINTS]
        dt_min = (b["t"] - a["t"]) / 60000
        if dt_min <= 0:
            continue
        r = (b[CORE] - a[CORE]) / dt_min
        gap = (a[AMBIENT] + b[AMBIENT]) / 2 - (a[CORE] + b[CORE]) / 2
        samples.append((gap, r))
        sxy += gap * r
        sxx += gap * gap

    k = sxy / sxx if sxx > 0 else 0.0
    base.k_per_min = round(k, 5) if k else None

    if k <= 0 or rate < STALL_RATE:
        base.status = "stalled"
        if 145 <= food_now <= 175 and pull_temp > 185:
            base.message = (
                f"Temperature has plateaued ({_fmt_rate(rate)}) — likely the stall. "
                "It will resume; wrapping speeds it up."
            )
        else:
            base.message = f"Temperature isn't rising ({_fmt_rate(rate)})"
        return base

    remaining_min = math.log((ambient - food_now) / (ambient - pull_temp)) / k
    eta = remaining_min * 60
    if eta > MAX_ETA_SECONDS:
        base.status = "stalled"
        base.message = "Rising too slowly to estimate"
        return base

    # Confidence: how well rate = k * gap explains the data, and how much data we have
    mean_r = sum(r for _, r in samples) / len(samples)
    ss_tot = sum((r - mean_r) ** 2 for _, r in samples)
    ss_res = sum((r - k * g) ** 2 for g, r in samples)
    fit = 1 - ss_res / ss_tot if ss_tot > 0 else 1.0
    # A steady rise has little variance to explain; judge it by relative error instead
    rel_err = math.sqrt(ss_res / len(samples)) / abs(mean_r) if mean_r else 1.0
    good_fit = fit > 0.5 or rel_err < 0.25
    ok_fit = fit > 0.2 or rel_err < 0.5

    if span >= 20 * 60 and good_fit:
        confidence = "high"
    elif span >= 10 * 60 and ok_fit:
        confidence = "medium"
    else:
        confidence = "low"

    base.status = "estimating"
    base.eta_seconds = round(eta)
    base.confidence = confidence
    base.message = f"Rising {_fmt_rate(rate)} with cooking temp around {ambient:.0f}°F"
    return base
