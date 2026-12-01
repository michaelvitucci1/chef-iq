"""Core-temperature estimator tests.

The fixture is a real pork-chop cook (30 Nov 2026): pull temp at 10:32, off the
heat about then, rested until 24:33. The original estimator switched to cooling
mode at 11:56, as soon as the handle sensor dropped below the meat, and the core
jumped 153.3 -> 164.8F to tip 4, the shallow sensor by the seared surface.
"""
import csv
from pathlib import Path

import pytest

from app.services.core import estimate_core

FIXTURE = Path(__file__).parent / "fixtures" / "pork_chop_rest.csv"


@pytest.fixture(scope="module")
def cook():
    with FIXTURE.open() as f:
        rows = [{k: float(v) for k, v in r.items()} for r in csv.DictReader(f)]
    for r in rows:
        r["est"] = estimate_core([r["tip1"], r["tip2"], r["tip3"], r["tip4"]], r["ambient"])
    return rows


def test_no_jumps_when_meat_comes_off_the_heat(cook):
    steps = [abs(b["est"].value - a["est"].value) for a, b in zip(cook, cook[1:])]
    assert max(steps) <= 3.0


def test_peak_is_the_centre_not_the_surface(cook):
    # Centre (tip 2 area) peaked at 155.5F; tip 4 by the surface hit 165F
    assert max(r["est"].value for r in cook) < 157.0


def test_tracks_centre_while_it_is_still_the_cold_spot(cook):
    # 11:56: tips 157.3 / 153.5 / 155.7 / 164.8, handle 149.9 (already below the meat)
    r = next(r for r in cook if r["elapsed_s"] >= 716)
    assert r["est"].mode == "heating"
    assert r["est"].value == pytest.approx(153.5, abs=1.0)


def test_switches_to_cooling_once_the_surface_is_coolest(cook):
    modes = [r["est"].mode for r in cook]
    first_cooling = modes.index("cooling")
    assert cook[first_cooling]["elapsed_s"] > 840  # not before ~14:00
    assert "heating" not in modes[first_cooling:]  # and no flicker back
    assert cook[-1]["est"].value == pytest.approx(cook[-1]["core_v1"], abs=0.1)


def test_unchanged_while_cooking(cook):
    for r in cook:
        if r["elapsed_s"] < 716:
            assert r["est"].value == r["core_v1"]


def test_interior_dip_is_heating_even_with_cool_ambient():
    est = estimate_core([157.0, 150.0, 152.0, 165.0], ambient=120.0)
    assert est.mode == "heating"
    assert est.value <= 150.0


def test_monotonic_profile_with_cool_ambient_is_cooling():
    est = estimate_core([150.0, 148.0, 145.0, 138.0], ambient=100.0)
    assert est.mode == "cooling"
    assert est.value >= 150.0
