"""Food-safety lethality: Salmonella log reduction from the core temperature over time.

Source: USDA FSIS, "Cooking Guideline for Meat and Poultry Products (Revised
Appendix A)", December 2021:
  * Table 2 - meat products, 6.5-log10 Salmonella (page 35)
  * Table 3 - chicken products, 7-log10 Salmonella, by fat % (page 37)
  * Table 4 - turkey products, 7-log10 Salmonella, by fat % (page 38)
The tables give, for each internal temperature, the dwell ("hold" or "rest")
time needed at that temperature. FSIS: 12% fat values may be used for higher or
unknown fat content.

Integrating a changing temperature: each interval at temperature T contributes
dt / dwell(T) of the full reduction, and the target is met when the sum reaches
1 ("cumulative or integrated lethality"). FSIS's tables don't themselves credit
lethality accumulated while heating, so this goes beyond what they strictly
validate. Everything else is deliberately conservative:
  * temperatures are rounded DOWN to the table's whole-degree row
  * nothing counts below the lowest row (130 F meat, 136 F poultry)
  * callers use the lower of two consecutive readings and skip data gaps
FSIS also treats relative humidity and come-up time as critical parameters;
neither can be measured by a probe.

This is a guide for home cooks, not a validated HACCP process.
"""
import math
from typing import Optional

M = 60.0  # seconds per minute

# Table 2: meat, 6.5-log10 column (seconds). 158 F and above: instant.
MEAT_6_5 = {
    130: 112 * M, 131: 89 * M, 132: 71 * M, 133: 56 * M, 134: 45 * M, 135: 36 * M,
    136: 28 * M, 137: 23 * M, 138: 18 * M, 139: 15 * M, 140: 12 * M, 141: 9 * M,
    142: 8 * M, 143: 6 * M, 144: 5 * M, 145: 4 * M, 146: 169, 147: 134, 148: 107,
    149: 85, 150: 67, 151: 54, 152: 43, 153: 34, 154: 27, 155: 22, 156: 17, 157: 14,
    158: 0,
}


def _row(*values: float, unit: float = M) -> list[float]:
    return [v * unit for v in values]


# Table 3: chicken, 7-log10, columns 1%..12% fat (seconds). 163 F and above: instant.
CHICKEN_7 = {
    136: _row(63.3, 64.5, 65.7, 67, 68.4, 69.9, 71.4, 73, 74.8, 76.7, 78.9, 81.4),
    137: _row(50.1, 51, 52.1, 53.2, 54.3, 55.5, 56.8, 58.2, 59.7, 61.4, 63.3, 65.5),
    138: _row(39.7, 40.5, 41.3, 42.2, 43.2, 44.2, 45.3, 46.4, 47.7, 49.2, 50.9, 52.9),
    139: _row(31.6, 32.2, 32.9, 33.6, 34.4, 35.2, 36.2, 37.2, 38.3, 39.6, 41.1, 43),
    140: _row(25.2, 25.7, 26.2, 26.8, 27.5, 28.2, 29, 29.8, 30.8, 32, 33.4, 35),
    141: _row(20.1, 20.5, 21, 21.5, 22, 22.6, 23.2, 24, 24.9, 25.9, 27.1, 28.7),
    142: _row(16.1, 16.4, 16.8, 17.2, 17.6, 18.1, 18.7, 19.4, 20.1, 21, 22.1, 23.5),
    143: _row(13, 13.2, 13.5, 13.8, 14.2, 14.6, 15.1, 15.6, 16.3, 17.1, 18.1, 19.3),
    144: _row(10.4, 10.6, 10.8, 11.1, 11.4, 11.8, 12.2, 12.6, 13.2, 13.9, 14.8, 15.9),
    145: _row(8.4, 8.6, 8.7, 8.9, 9.2, 9.5, 9.8, 10.2, 10.7, 11.3, 12.1, 13),
    146: _row(6.8, 6.9, 7, 7.2, 7.4, 7.6, 7.9, 8.2, 8.6, 9.1, 9.8, 10.6),
    147: _row(5.5, 5.5, 5.6, 5.7, 5.9, 6.1, 6.3, 6.6, 6.9, 7.4, 7.9, 8.6),
    148: _row(4.4, 4.4, 4.5, 4.5, 4.7, 4.8, 5, 5.2, 5.5, 5.8, 6.3, 6.8),
    149: _row(3.5, 3.5, 3.5, 3.6, 3.6, 3.8, 3.9, 4.1, 4.3, 4.6, 4.9, 5.4),
    150: _row(2.7, 2.7, 2.7, 2.7, 2.8, 2.9, 3, 3.1, 3.3, 3.5, 3.8, 4.2),
    151: _row(2.1, 2, 2, 2.1, 2.1, 2.1, 2.2, 2.3, 2.5, 2.6, 2.9, 3.1),
    152: _row(1.5, 1.5, 1.5, 1.6, 1.6, 1.6, 1.7, 1.7, 1.8, 1.9, 2.1, 2.3),
    153: _row(1.2, 1.2, 1.2, 1.2, 1.3, 1.3, 1.3, 1.3, 1.4, 1.4, 1.4, 1.6),
    154: [55.9, 56.9, 58, 59.1, 60, 60, 60, 1.1 * M, 1.1 * M, 1.1 * M, 1.1 * M, 1.1 * M],
    155: [44.2, 45, 45.9, 46.8, 47.7, 48.6, 49.5, 50.4, 51.4, 52.4, 53.4, 54.4],
    156: [35, 35.6, 36.3, 37, 37.7, 38.4, 39.2, 39.9, 40.7, 41.4, 42.2, 43],
    157: [27.7, 28.2, 28.7, 29.3, 29.8, 30.4, 31, 31.6, 32.2, 32.8, 33.4, 34],
    158: [21.9, 22.3, 22.7, 23.2, 23.6, 24, 24.5, 25, 25.4, 25.9, 26.4, 26.9],
    159: [17.3, 17.6, 18, 18.3, 18.7, 19, 19.4, 19.8, 20.1, 20.5, 20.9, 21.3],
    160: [13.7, 14, 14.2, 14.5, 14.8, 15, 15.3, 15.6, 15.9, 16.2, 16.5, 16.9],
    161: [10.8, 11, 11.2, 11.5, 11.7, 11.9, 12.1, 12.4, 12.6, 12.8, 13.1, 13.3],
    162: [0, 0, 0, 0, 0, 0, 9.6, 9.8, 10, 10.2, 10.3, 10.5],
    163: [0] * 12,
}

# Table 4: turkey, 7-log10, columns 1%..12% fat (seconds). 165 F and above: instant.
TURKEY_7 = {
    136: _row(64, 64.3, 64.6, 64.9, 65.3, 65.8, 66.3, 66.9, 67.6, 68.4, 69.5, 70.8),
    137: _row(51.9, 52.2, 52.4, 52.8, 53.2, 53.6, 54.1, 54.7, 55.3, 56.2, 57.2, 58.5),
    138: _row(42.2, 42.5, 42.7, 43, 43.4, 43.8, 44.2, 44.8, 45.4, 46.2, 47.2, 48.5),
    139: _row(34.4, 34.6, 34.9, 35.1, 35.4, 35.8, 36.2, 36.7, 37.3, 38.1, 39.1, 40.4),
    140: _row(28.1, 28.3, 28.5, 28.7, 29, 29.3, 29.7, 30.2, 30.8, 31.5, 32.5, 33.7),
    141: _row(23, 23.2, 23.3, 23.5, 23.8, 24.1, 24.4, 24.9, 25.5, 26.2, 27.1, 28.2),
    142: _row(18.9, 19, 19.1, 19.3, 19.5, 19.8, 20.1, 20.5, 21.1, 21.7, 22.6, 23.7),
    143: _row(15.5, 15.6, 15.7, 15.9, 16.1, 16.3, 16.6, 17, 17.4, 18, 18.8, 19.8),
    144: _row(12.8, 12.8, 12.9, 13, 13.2, 13.4, 13.7, 14, 14.4, 15, 15.7, 16.6),
    145: _row(10.5, 10.6, 10.6, 10.7, 10.8, 11, 11.3, 11.5, 11.9, 12.4, 13, 13.8),
    146: _row(8.7, 8.7, 8.7, 8.8, 8.9, 9, 9.2, 9.5, 9.8, 10.2, 10.8, 11.5),
    147: _row(7.1, 7.1, 7.1, 7.2, 7.3, 7.4, 7.5, 7.7, 8, 8.4, 8.8, 9.4),
    148: _row(5.8, 5.8, 5.8, 5.8, 5.9, 6, 6.1, 6.3, 6.5, 6.8, 7.2, 7.7),
    149: _row(4.7, 4.7, 4.7, 4.7, 4.7, 4.8, 4.9, 5, 5.2, 5.4, 5.8, 6.2),
    150: _row(3.8, 3.7, 3.7, 3.7, 3.7, 3.8, 3.9, 4, 4.1, 4.3, 4.5, 4.9),
    151: _row(3, 2.9, 2.9, 2.9, 2.9, 2.9, 3, 3.1, 3.2, 3.3, 3.5, 3.8),
    152: _row(2.3, 2.3, 2.3, 2.3, 2.3, 2.3, 2.3, 2.3, 2.4, 2.5, 2.7, 2.8),
    153: _row(1.8, 1.8, 1.9, 1.9, 1.9, 1.9, 1.9, 1.9, 1.9, 1.9, 1.9, 2.1),
    154: _row(1.5, 1.5, 1.5, 1.5, 1.5, 1.5, 1.5, 1.5, 1.5, 1.6, 1.6, 1.6),
    155: _row(1.2, 1.2, 1.2, 1.2, 1.2, 1.2, 1.2, 1.3, 1.3, 1.3, 1.3, 1.3),
    156: [59, 59.3, 59.5, 59.8, 60, 60, 60, 60, 60, 60, 60, 60],
    157: [47.9, 48.1, 48.3, 48.5, 48.8, 49, 49.2, 49.5, 49.7, 49.9, 50.2, 50.4],
    158: [38.8, 39, 39.2, 39.4, 39.6, 39.8, 40, 40.1, 40.3, 40.5, 40.7, 40.9],
    159: [31.5, 31.7, 31.8, 32, 32.1, 32.3, 32.4, 32.6, 32.7, 32.9, 33, 33.2],
    160: [25.6, 25.7, 25.8, 26, 26.1, 26.2, 26.3, 26.4, 26.6, 26.7, 26.8, 26.9],
    161: [20.8, 20.9, 21, 21.1, 21.2, 21.3, 21.4, 21.5, 21.6, 21.7, 21.8, 21.9],
    162: [16.7, 16.9, 17, 17.1, 17.2, 17.3, 17.3, 17.4, 17.5, 17.6, 17.7, 17.7],
    163: [13.7, 13.7, 13.8, 13.9, 13.9, 14, 14.1, 14.1, 14.2, 14.3, 14.3, 14.4],
    164: [11.1, 11.2, 11.2, 11.3, 11.3, 11.4, 11.4, 11.5, 11.5, 11.6, 11.6, 11.7],
    165: [0] * 12,
}

STANDARDS = {
    "meat": {
        "label": "Meat · 6.5-log Salmonella",
        "log_target": 6.5,
        "source": "FSIS Appendix A (2021), Table 2",
    },
    "chicken": {
        "label": "Chicken · 7-log Salmonella",
        "log_target": 7.0,
        "source": "FSIS Appendix A (2021), Table 3",
    },
    "turkey": {
        "label": "Turkey · 7-log Salmonella",
        "log_target": 7.0,
        "source": "FSIS Appendix A (2021), Table 4",
    },
}

UNKNOWN_FAT = 12  # FSIS: 12% values may be used for higher or unknown fat content

# FSIS come-up-time option: total time between 50 and 130 F while heating <= 6 h
DANGER_LOW_F = 50.0
DANGER_HIGH_F = 130.0
DANGER_LIMIT_SECONDS = 6 * 3600


def _table(standard: str) -> dict:
    return {"meat": MEAT_6_5, "chicken": CHICKEN_7, "turkey": TURKEY_7}[standard]


def dwell_seconds(standard: str, temp_f: float, fat_pct: Optional[int] = None) -> Optional[float]:
    """
    Dwell time needed at temp_f for the full reduction, or None below the table
    (no lethality is credited). 0 means the reduction is instant.
    """
    table = _table(standard)
    row = math.floor(temp_f)  # conservative: round down to the table row
    lo, hi = min(table), max(table)
    if row < lo:
        return None
    row = min(row, hi)  # top row is the "instant" row
    value = table[row]
    if isinstance(value, list):
        fat = UNKNOWN_FAT if fat_pct is None else max(1, min(12, int(fat_pct)))
        return value[fat - 1]
    return value


def add_lethality(
    fraction: float, standard: str, temp_f: float, dt_seconds: float, fat_pct: Optional[int] = None
) -> float:
    """Lethality fraction after holding temp_f for dt_seconds (1.0 = target met)."""
    need = dwell_seconds(standard, temp_f, fat_pct)
    if need is None or dt_seconds <= 0:
        return fraction
    if need == 0:
        return 1.0
    return min(1.0, fraction + dt_seconds / need)


def log_reduction(fraction: float, standard: str) -> float:
    return round(min(1.0, fraction) * STANDARDS[standard]["log_target"], 2)


def seconds_to_safe(fraction: float, standard: str, temp_f: float, fat_pct: Optional[int] = None) -> Optional[float]:
    """Remaining hold time at temp_f to reach the target, or None if temp_f gives no lethality."""
    if fraction >= 1:
        return 0.0
    need = dwell_seconds(standard, temp_f, fat_pct)
    if need is None:
        return None
    return (1 - fraction) * need


def standards_payload() -> list[dict]:
    """Tables for the frontend (temperature -> seconds; poultry per fat %)."""
    out = []
    for key, meta in STANDARDS.items():
        table = _table(key)
        out.append({
            "key": key,
            **meta,
            "min_temp": min(table),
            "by_fat": isinstance(next(iter(table.values())), list),
            "table": {str(t): v for t, v in table.items()},
        })
    return out
