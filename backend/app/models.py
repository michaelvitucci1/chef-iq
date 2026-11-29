from datetime import datetime
from sqlalchemy import Boolean, Column, DateTime, Float, ForeignKey, Index, Integer, String, func
from sqlalchemy.orm import relationship, declarative_base

Base = declarative_base()


class Probe(Base):
    __tablename__ = "probes"

    id = Column(Integer, primary_key=True, index=True)
    mac_address = Column(String, unique=True, index=True, nullable=False)
    name = Column(String, nullable=True)  # User-assigned friendly name
    model = Column(String, default="CQ60")
    color = Column(String, default="#3B82F6")  # UI theme color
    is_active = Column(Boolean, default=True, index=True)
    first_seen = Column(DateTime, default=func.now())
    last_seen = Column(DateTime, default=func.now(), onupdate=func.now())

    # Relationships
    readings = relationship("Reading", back_populates="probe", cascade="all, delete-orphan")


class Reading(Base):
    __tablename__ = "readings"

    id = Column(Integer, primary_key=True, index=True)
    probe_id = Column(Integer, ForeignKey("probes.id"), index=True, nullable=False)
    sensor_type = Column(String, index=True, nullable=False)  # e.g., "food_temperature"
    value = Column(Float, nullable=True)  # Null for sensors that report non-numeric
    timestamp = Column(DateTime, default=func.now(), index=True)

    # Composite index for efficient time-series queries
    __table_args__ = (
        Index('idx_probe_sensor_time', 'probe_id', 'sensor_type', 'timestamp'),
    )

    # Relationship
    probe = relationship("Probe", back_populates="readings")


class Cook(Base):
    """A cook session. Probes are attached through CookProbe, each with its own target."""
    __tablename__ = "cooks"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, nullable=False)
    notes = Column(String, nullable=True)
    started_at = Column(DateTime, nullable=False, index=True)
    ended_at = Column(DateTime, nullable=True, index=True)  # null while active

    probes = relationship(
        "CookProbe", back_populates="cook", cascade="all, delete-orphan", order_by="CookProbe.id"
    )


class CookProbe(Base):
    """One probe's role in a cook, e.g. 'Breast' at 165F, with its own progress."""
    __tablename__ = "cook_probes"

    id = Column(Integer, primary_key=True, index=True)
    cook_id = Column(Integer, ForeignKey("cooks.id"), nullable=False, index=True)
    probe_id = Column(Integer, ForeignKey("probes.id"), nullable=False, index=True)
    label = Column(String, nullable=True)         # where it is, e.g. "Breast"
    protein = Column(String, nullable=True)       # preset key, e.g. "chicken_breast"
    target_temp = Column(Float, nullable=False)   # desired final temp after resting (F)
    carryover = Column(Float, default=0)          # expected rise while resting (F)

    added_at = Column(DateTime, nullable=False)
    removed_at = Column(DateTime, nullable=True)  # set if taken out before the cook ended
    done_at = Column(DateTime, nullable=True)     # when pull temp was reached

    start_temp = Column(Float, nullable=True)
    final_temp = Column(Float, nullable=True)
    peak_temp = Column(Float, nullable=True)
    avg_ambient_temp = Column(Float, nullable=True)

    notified_approaching = Column(Boolean, default=False)
    notified_done = Column(Boolean, default=False)

    # Food safety (services/food_safety.py): Salmonella lethality from the core temp
    safety_standard = Column(String, nullable=True)  # meat | chicken | turkey | null = none
    fat_pct = Column(Integer, nullable=True)         # poultry tables; null = unknown (12%)
    lethality = Column(Float, default=0)             # fraction of the target reduction, 0..1
    safe_at = Column(DateTime, nullable=True)        # when the target reduction was reached
    notified_safe = Column(Boolean, default=False)
    danger_zone_seconds = Column(Float, default=0)   # time at 50-130F before the pull temp
    notified_danger = Column(Boolean, default=False)

    cook = relationship("Cook", back_populates="probes")
    probe = relationship("Probe")
