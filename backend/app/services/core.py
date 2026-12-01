"""Estimate the true core temperature from the probe's tip sensors.

The CQ60 has four temperature sensors along the shaft (tip 1 at the point,
tip 4 nearest the handle, assumed evenly spaced) plus an ambient sensor in the
handle. Its own "food" value is simply the coldest of tips 1-3 (verified
against recorded packets).

The core of a piece of meat is the point farthest from the heat, so along the
probe it's the extreme of the temperature profile: the *minimum* while the
meat is heating, the *maximum* while it cools (e.g. resting). If the probe
passes through the centre, that extreme can lie between two sensors and be
colder than any of them. That's what a "true core" estimate adds:

0. Decide heating vs cooling. A dip inside the meat (an interior sensor
   colder than both ends) means the centre is still the cold spot: heating,
   whatever ambient says. Otherwise it's cooling once ambient is clearly
   below the meat. Just after meat comes off the heat the ambient sensor
   drops first while the centre is still rising; going by ambient alone made
   the core jump ~11F to the seared surface near the end of the probe.

1. Drop sensors that are in air rather than meat: contiguous sensors at the
   handle end whose reading is close to ambient while deeper sensors aren't.
2. Fit a quadratic through the remaining sensors (temperature vs. position).
3. If the curve's turning point lies within the inserted span, use it (capped
   so noise can't extrapolate far); otherwise use the most extreme sensor.
"""
from dataclasses import dataclass
from typing import Optional, Sequence

CORE = "core_temperature"
CORE_POSITION = "core_position"  # 1.0 = tip 1 … 4.0 = tip 4, may be fractional
FOOD = "food_temperature"
TIP_KEYS = tuple(f"probe_tip_{i}_temperature" for i in range(1, 5))
AMBIENT = "ambient_temperature"

# A sensor is "in air" if its gap to ambient is under this fraction of the
# largest gap among the sensors (and the largest gap is meaningful).
AIR_GAP_FRACTION = 0.35
MIN_GRADIENT_F = 15.0
# How far past the most extreme sensor the fitted curve may extrapolate
MAX_EXTRAPOLATION_F = 5.0
MAX_EXTRAPOLATION_SPREAD = 0.5  # …and at most this fraction of the sensor spread
# Treat the meat as cooling (core = hottest point) only when ambient is clearly
# below every in-meat sensor. Anything ambiguous uses the coldest point, which
# can only understate doneness, never overstate it.
COOLING_MARGIN_F = 2.0


@dataclass
class CoreEstimate:
    value: float
    position: float           # 1-based sensor position of the core
    sensors_in_meat: int
    method: str               # fit | extreme | food
    mode: str = "heating"     # heating: core = coldest point; cooling: core = hottest point


def _quadratic_fit(xs: Sequence[float], ys: Sequence[float]) -> Optional[tuple[float, float, float]]:
    """Least-squares y = a x^2 + b x + c. Returns (a, b, c) or None if degenerate."""
    n = len(xs)
    if n < 3:
        return None
    s = [sum(x ** k for x in xs) for k in range(5)]
    t = [sum((x ** k) * y for x, y in zip(xs, ys)) for k in range(3)]
    # Normal equations, solved with Cramer's rule (3x3)
    m = [[s[4], s[3], s[2]], [s[3], s[2], s[1]], [s[2], s[1], s[0]]]
    r = [t[2], t[1], t[0]]

    def det(a):
        return (a[0][0] * (a[1][1] * a[2][2] - a[1][2] * a[2][1])
                - a[0][1] * (a[1][0] * a[2][2] - a[1][2] * a[2][0])
                + a[0][2] * (a[1][0] * a[2][1] - a[1][1] * a[2][0]))

    d = det(m)
    if abs(d) < 1e-9:
        return None
    coeffs = []
    for col in range(3):
        mc = [row[:] for row in m]
        for i in range(3):
            mc[i][col] = r[i]
        coeffs.append(det(mc) / d)
    return coeffs[0], coeffs[1], coeffs[2]


def estimate_core(
    tips: Sequence[Optional[float]],
    ambient: Optional[float],
    food: Optional[float] = None,
) -> Optional[CoreEstimate]:
    """
    Args:
        tips: tip 1..4 temperatures (°F), None where a sensor has no reading.
        ambient: handle/ambient temperature (°F).
        food: the probe's own food value, used only if no tips are available.
    """
    sensors = [(i + 1, t) for i, t in enumerate(tips) if t is not None]
    if not sensors:
        return CoreEstimate(food, 1.0, 0, "food") if food is not None else None

    # 1. Exclude in-air sensors from the handle end inward
    if ambient is not None and len(sensors) > 1:
        gaps = [abs(ambient - t) for _, t in sensors]
        max_gap = max(gaps)
        if max_gap >= MIN_GRADIENT_F:
            while len(sensors) > 1 and abs(ambient - sensors[-1][1]) < AIR_GAP_FRACTION * max_gap:
                sensors.pop()

    xs = [float(p) for p, _ in sensors]
    ys = [t for _, t in sensors]

    # Heating → core is the minimum; clearly cooling (resting) → maximum. An
    # interior minimum means the centre is still the cold spot, so keep heating
    i_lo = min(range(len(ys)), key=lambda i: ys[i])
    dip_inside = 0 < i_lo < len(ys) - 1
    ambient_below = ambient is not None and ambient < min(ys) - COOLING_MARGIN_F
    heating = dip_inside or not ambient_below
    sign = 1.0 if heating else -1.0  # work in "coldest = smallest" space
    zs = [sign * y for y in ys]

    i_ext = min(range(len(zs)), key=lambda i: zs[i])
    mode = "heating" if heating else "cooling"
    best = CoreEstimate(ys[i_ext], xs[i_ext], len(sensors), "extreme", mode)

    # 2-3. Quadratic turning point inside the inserted span
    fit = _quadratic_fit(xs, zs)
    if fit is not None:
        a, b, c = fit
        if a > 1e-6:
            xv = -b / (2 * a)
            if xs[0] <= xv <= xs[-1]:
                zv = a * xv * xv + b * xv + c
                spread = max(zs) - min(zs)
                floor = zs[i_ext] - min(MAX_EXTRAPOLATION_F, MAX_EXTRAPOLATION_SPREAD * spread)
                zv = max(floor, min(zv, zs[i_ext]))
                best = CoreEstimate(sign * zv, xv, len(sensors), "fit", mode)

    best.value = round(best.value, 1)
    best.position = round(best.position, 2)
    return best


def core_from_readings(values: dict[str, Optional[float]]) -> Optional[CoreEstimate]:
    """Convenience wrapper taking a {sensor_type: °F} dict from one packet."""
    return estimate_core([values.get(k) for k in TIP_KEYS], values.get(AMBIENT), values.get(FOOD))
