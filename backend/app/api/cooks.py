"""Cooks: a session with one or more probes, each with its own target temperature."""
import json
import re
from datetime import datetime
from app.timeutil import utcnow
from typing import List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import Cook, CookProbe, Probe, Reading
from app.schemas import (
    CookCreate,
    CookProbeCreate,
    CookProbeResponse,
    CookProbeUpdate,
    CookResponse,
    CookUpdate,
)
from app.services.cook_service import (
    active_cook_probe,
    cook_probe_prediction,
    is_ready,
    pull_temp,
    safety_summary,
)
from app.services import live_cache
from app.services.cook_export import export_cook
from app.services.core import AMBIENT, CORE

router = APIRouter()


# ----------------------------------------------------------------- helpers

def _get_cook(db: Session, cook_id: int) -> Cook:
    cook = db.query(Cook).filter(Cook.id == cook_id).first()
    if not cook:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"Cook {cook_id} not found")
    return cook


def _get_cook_probe(cook: Cook, cook_probe_id: int) -> CookProbe:
    cp = next((p for p in cook.probes if p.id == cook_probe_id), None)
    if not cp:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Probe slot {cook_probe_id} is not part of cook {cook.id}",
        )
    return cp


def _require_active(cook: Cook) -> None:
    if cook.ended_at is not None:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="This cook has already ended")


def _latest_core(db: Session, probe_id: int) -> Optional[float]:
    """Current core temp: the live packet cache, else the newest stored reading."""
    live = live_cache.get(probe_id, CORE)
    if live is not None and live[0] is not None:
        return live[0]
    r = db.query(Reading).filter(
        Reading.probe_id == probe_id, Reading.sensor_type == CORE, Reading.value.isnot(None)
    ).order_by(Reading.timestamp.desc()).first()
    return r.value if r else None


def _check_targets(target: float, carryover: float) -> None:
    if carryover < 0 or carryover >= target:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Carryover must be below the target")


def _new_cook_probe(db: Session, data: CookProbeCreate, now: datetime) -> CookProbe:
    """Validate and build a probe slot; the probe must exist and not be in another cook."""
    probe = db.query(Probe).filter(Probe.id == data.probe_id).first()
    if not probe:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"Probe {data.probe_id} not found")
    existing = active_cook_probe(db, data.probe_id)
    if existing:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"{probe.name or probe.mac_address} is already in “{existing.cook.name}”",
        )
    _check_targets(data.target_temp, data.carryover)
    return CookProbe(
        **data.model_dump(),
        added_at=now,
        start_temp=_latest_core(db, data.probe_id),
    )


def _window_stats(db: Session, cp: CookProbe, end: datetime) -> dict:
    """Peak/final core and average ambient for one probe over its time in the cook."""
    base = db.query(Reading).filter(
        Reading.probe_id == cp.probe_id,
        Reading.timestamp >= cp.added_at,
        Reading.timestamp <= end,
        Reading.value.isnot(None),
    )
    peak = base.filter(Reading.sensor_type == CORE).with_entities(func.max(Reading.value)).scalar()
    avg_amb = base.filter(Reading.sensor_type == AMBIENT).with_entities(func.avg(Reading.value)).scalar()
    last = base.filter(Reading.sensor_type == CORE).order_by(Reading.timestamp.desc()).first()
    return {
        "peak_temp": round(peak, 1) if peak is not None else None,
        "avg_ambient_temp": round(avg_amb, 1) if avg_amb is not None else None,
        "final_temp": last.value if last else None,
    }


def _finalize(db: Session, cp: CookProbe, end: datetime) -> None:
    """Freeze a probe slot's stats when it leaves the cook (removed or cook stopped)."""
    for field, value in _window_stats(db, cp, end).items():
        setattr(cp, field, value)


def _response(db: Session, cook: Cook, with_prediction: bool = False) -> CookResponse:
    probes = []
    for cp in cook.probes:
        r = CookProbeResponse.model_validate(cp)
        r.pull_temp = pull_temp(cp)
        r.ready = is_ready(cp)
        live = cook.ended_at is None and cp.removed_at is None
        r.safety = safety_summary(cp, _latest_core(db, cp.probe_id) if live else None)
        if live:
            # running stats for a probe still cooking
            stats = _window_stats(db, cp, utcnow())
            r.peak_temp, r.avg_ambient_temp, r.final_temp = (
                stats["peak_temp"], stats["avg_ambient_temp"], stats["final_temp"]
            )
            if with_prediction:
                r.prediction = cook_probe_prediction(db, cp)
        probes.append(r)
    return CookResponse(
        id=cook.id, name=cook.name, notes=cook.notes,
        started_at=cook.started_at, ended_at=cook.ended_at, probes=probes,
    )


def _rearm(db: Session, cp: CookProbe) -> None:
    """After a target change, let notifications fire again if not yet reached."""
    core = _latest_core(db, cp.probe_id)
    reached = core is not None and core >= pull_temp(cp)
    cp.notified_done = reached
    cp.notified_approaching = reached
    if not reached:
        cp.done_at = None
    elif cp.done_at is None:
        cp.done_at = utcnow()


# ----------------------------------------------------------------- cooks

@router.get("", response_model=List[CookResponse])
def list_cooks(
    probe_id: Optional[int] = Query(None, description="Only cooks that used this probe"),
    limit: int = Query(50, le=500),
    db: Session = Depends(get_db),
):
    """Cook history, newest first (includes active cooks)."""
    q = db.query(Cook)
    if probe_id is not None:
        q = q.filter(Cook.probes.any(CookProbe.probe_id == probe_id))
    cooks = q.order_by(Cook.started_at.desc()).limit(limit).all()
    return [_response(db, c) for c in cooks]


@router.get("/active", response_model=List[CookResponse])
def active_cooks(db: Session = Depends(get_db)):
    """Running cooks with a live prediction for each probe."""
    cooks = db.query(Cook).filter(Cook.ended_at.is_(None)).order_by(Cook.started_at).all()
    return [_response(db, c, with_prediction=True) for c in cooks]


@router.post("", response_model=CookResponse, status_code=status.HTTP_201_CREATED)
def start_cook(data: CookCreate, db: Session = Depends(get_db)):
    """Start a cook with one or more probes."""
    ids = [p.probe_id for p in data.probes]
    if len(ids) != len(set(ids)):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="A probe can only be added once")

    now = utcnow()
    cook = Cook(name=data.name, notes=data.notes, started_at=now)
    cook.probes = [_new_cook_probe(db, p, now) for p in data.probes]
    db.add(cook)
    db.commit()
    db.refresh(cook)
    return _response(db, cook, with_prediction=True)


@router.get("/{cook_id}", response_model=CookResponse)
def get_cook(cook_id: int, db: Session = Depends(get_db)):
    return _response(db, _get_cook(db, cook_id), with_prediction=True)


@router.get("/{cook_id}/export")
def export_cook_data(cook_id: int, db: Session = Depends(get_db)):
    """Download every stored reading of the cook (unaveraged) with its settings, as JSON."""
    cook = _get_cook(db, cook_id)
    slug = re.sub(r"[^a-z0-9]+", "-", cook.name.lower()).strip("-") or "cook"
    filename = f"cook-{cook.id}-{slug}.json"
    return Response(
        content=json.dumps(export_cook(db, cook), separators=(",", ":"), ensure_ascii=False),
        media_type="application/json",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.patch("/{cook_id}", response_model=CookResponse)
def update_cook(cook_id: int, data: CookUpdate, db: Session = Depends(get_db)):
    """Rename or edit notes."""
    cook = _get_cook(db, cook_id)
    for field, value in data.model_dump(exclude_unset=True).items():
        setattr(cook, field, value)
    db.commit()
    db.refresh(cook)
    return _response(db, cook, with_prediction=True)


@router.post("/{cook_id}/stop", response_model=CookResponse)
def stop_cook(cook_id: int, db: Session = Depends(get_db)):
    """End the cook and record final stats for every probe still in it."""
    cook = _get_cook(db, cook_id)
    _require_active(cook)
    now = utcnow()
    cook.ended_at = now
    for cp in cook.probes:
        if cp.removed_at is None:
            _finalize(db, cp, now)
    db.commit()
    db.refresh(cook)
    return _response(db, cook)


@router.delete("/{cook_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_cook(cook_id: int, db: Session = Depends(get_db)):
    """Delete a cook record (readings are kept)."""
    db.delete(_get_cook(db, cook_id))
    db.commit()
    return None


# ----------------------------------------------------------------- probes in a cook

@router.post("/{cook_id}/probes", response_model=CookResponse, status_code=status.HTTP_201_CREATED)
def add_probe(cook_id: int, data: CookProbeCreate, db: Session = Depends(get_db)):
    """Add a probe to a running cook."""
    cook = _get_cook(db, cook_id)
    _require_active(cook)
    cook.probes.append(_new_cook_probe(db, data, utcnow()))
    db.commit()
    db.refresh(cook)
    return _response(db, cook, with_prediction=True)


@router.patch("/{cook_id}/probes/{cook_probe_id}", response_model=CookResponse)
def update_probe(cook_id: int, cook_probe_id: int, data: CookProbeUpdate, db: Session = Depends(get_db)):
    """Change a probe's label, preset, or targets (targets re-arm its notifications)."""
    cook = _get_cook(db, cook_id)
    cp = _get_cook_probe(cook, cook_probe_id)
    changes = data.model_dump(exclude_unset=True)
    safety_changed = any(
        k in changes and changes[k] != getattr(cp, k) for k in ("safety_standard", "fat_pct")
    )
    for field, value in changes.items():
        setattr(cp, field, value)
    if safety_changed:
        # Lethality is specific to the standard and fat level: start again (conservative)
        cp.lethality = 0.0
        cp.safe_at = None
        cp.notified_safe = False
        if cp.done_at is not None and cp.safety_standard:
            cp.notified_done = False  # so "pull it" fires again once safe
    if "target_temp" in changes or "carryover" in changes:
        _check_targets(cp.target_temp, cp.carryover)
        if cook.ended_at is None and cp.removed_at is None:
            _rearm(db, cp)
    db.commit()
    db.refresh(cook)
    return _response(db, cook, with_prediction=True)


@router.delete("/{cook_id}/probes/{cook_probe_id}", response_model=CookResponse)
def remove_probe(cook_id: int, cook_probe_id: int, db: Session = Depends(get_db)):
    """Take a probe out of a running cook (it stays in the cook's history)."""
    cook = _get_cook(db, cook_id)
    _require_active(cook)
    cp = _get_cook_probe(cook, cook_probe_id)
    if cp.removed_at is not None:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Probe already removed")
    if sum(1 for p in cook.probes if p.removed_at is None) <= 1:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This is the cook's last probe. Stop the cook instead.",
        )
    now = utcnow()
    cp.removed_at = now
    _finalize(db, cp, now)
    db.commit()
    db.refresh(cook)
    return _response(db, cook, with_prediction=True)
