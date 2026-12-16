from datetime import date, datetime

from fastapi import APIRouter, HTTPException, Query

from app.modules.alerts import policy
from app.modules.prediction.repository import get_static
from app.modules.evidence.service import UnknownDistrict, district_evidence

router = APIRouter(prefix="/evidence", tags=["Evidence"])


@router.get("/districts")
async def list_districts():
    """The 64 districts, with whether the model can forecast each. For choosing a district; carries no readings."""

    rows = sorted(get_static().values(), key=lambda r: r["name"])
    return {"count": len(rows), "districts": [
        {"pcode": r["pcode"], "name": r["name"], "division": r["division"], "forecast_supported": bool(r["labelled"])} for r in rows]}


@router.get("/districts/{pcode}")
async def get_district_evidence(
    pcode: str,
    target_date: date | None = Query(default=None, description="Day to explain; default today in Bangladesh"),
):
    """Forecast, alert decision, environmental evidence and data trust for one district and day, each with its source.

    The forecast and alert parts are the same stored records /predictions and /alerts return. A day with no stored
    forecast answers 200 with forecast.status "unavailable": that is not a low-risk result."""

    day = target_date or datetime.now(policy.DHAKA).date()

    try:
        return await district_evidence(pcode.upper(), day)
    except UnknownDistrict:
        raise HTTPException(status_code=404, detail=f"Unknown district {pcode}")
