"""Food-safety reference data for the UI."""
from fastapi import APIRouter

from app.services.food_safety import DANGER_LIMIT_SECONDS, UNKNOWN_FAT, standards_payload

router = APIRouter()


@router.get("/standards")
def get_standards():
    """FSIS time-temperature tables (seconds of dwell per whole °F) used for lethality."""
    return {
        "standards": standards_payload(),
        "unknown_fat_pct": UNKNOWN_FAT,
        "danger_zone_limit_seconds": DANGER_LIMIT_SECONDS,
        "source": "USDA FSIS, Cooking Guideline for Meat and Poultry Products (Revised Appendix A), Dec 2021",
    }
