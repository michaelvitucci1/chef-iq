"""Probe management API endpoints."""
from typing import List
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import Probe
from app.schemas import ProbeResponse, ProbeUpdate

router = APIRouter()


@router.get("", response_model=List[ProbeResponse])
def list_probes(
    skip: int = 0,
    limit: int = 100,
    include_inactive: bool = False,
    db: Session = Depends(get_db)
):
    """
    List all discovered probes.

    Args:
        skip: Number of records to skip (pagination)
        limit: Maximum number of records to return
        include_inactive: Include inactive/deleted probes
        db: Database session

    Returns:
        List of probe objects
    """
    query = db.query(Probe)

    if not include_inactive:
        query = query.filter(Probe.is_active == True)

    probes = query.offset(skip).limit(limit).all()
    return probes


@router.get("/{probe_id}", response_model=ProbeResponse)
def get_probe(probe_id: int, db: Session = Depends(get_db)):
    """
    Get a specific probe by ID.

    Args:
        probe_id: Probe ID
        db: Database session

    Returns:
        Probe object

    Raises:
        HTTPException: If probe not found
    """
    probe = db.query(Probe).filter(Probe.id == probe_id).first()

    if not probe:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Probe with ID {probe_id} not found"
        )

    return probe


@router.patch("/{probe_id}", response_model=ProbeResponse)
def update_probe(
    probe_id: int,
    probe_update: ProbeUpdate,
    db: Session = Depends(get_db)
):
    """
    Update probe properties (name, color, etc.).

    Args:
        probe_id: Probe ID
        probe_update: Update data
        db: Database session

    Returns:
        Updated probe object

    Raises:
        HTTPException: If probe not found
    """
    probe = db.query(Probe).filter(Probe.id == probe_id).first()

    if not probe:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Probe with ID {probe_id} not found"
        )

    # Update fields that are provided
    update_data = probe_update.model_dump(exclude_unset=True)
    for field, value in update_data.items():
        setattr(probe, field, value)

    db.commit()
    db.refresh(probe)

    return probe


@router.delete("/{probe_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_probe(probe_id: int, db: Session = Depends(get_db)):
    """
    Soft delete a probe (set is_active=False).

    Args:
        probe_id: Probe ID
        db: Database session

    Raises:
        HTTPException: If probe not found
    """
    probe = db.query(Probe).filter(Probe.id == probe_id).first()

    if not probe:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Probe with ID {probe_id} not found"
        )

    # Soft delete
    probe.is_active = False
    db.commit()

    return None
