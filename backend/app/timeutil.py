"""Time helpers.

The database stores naive datetimes in UTC. datetime.utcnow() produced exactly
that but is deprecated (Python 3.12+), so this returns the same value without it.
"""
from datetime import datetime, timezone


def utcnow() -> datetime:
    """Current UTC time as a naive datetime (matches stored timestamps)."""
    return datetime.now(timezone.utc).replace(tzinfo=None)
