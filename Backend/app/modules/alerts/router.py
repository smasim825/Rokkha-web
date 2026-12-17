from datetime import date
from typing import Literal

from fastapi import APIRouter, HTTPException, Query

from app.modules.alerts import history
from app.modules.alerts.schemas import AlertListResponse
from app.modules.alerts.service import alerts_for
from app.modules.prediction.service import stored_predictions


router = APIRouter(
    prefix="/alerts",
    tags=["Alerts"]
)


@router.get(
    "",
    response_model=AlertListResponse
)
async def get_alerts(
    target_date: date,
    min_level: Literal["watch", "alert"] = Query(
        default="watch",
        description="'watch' returns watches and alerts; 'alert' only alerts"
    )
):

    alerts = await alerts_for(target_date, min_level)

    if alerts is None:
        raise HTTPException(
            status_code=404,
            detail="No predictions stored for that day. Create them with POST /api/v1/predictions."
        )

    return alerts


@router.get("/latest")
async def get_latest_days():

    # Where to look when a chosen day has nothing stored: the newest stored day, and the newest day whose
    # stored forecasts raised a Watch or Alert (null when there is none). Read-only; nothing is made up.
    from app.modules.prediction.repository import latest_days
    return await latest_days()


@router.get("/history")
async def get_alert_history(target_date: date):

    # Every level change recorded when predictions for this day were issued: created, escalated,
    # de_escalated, resolved. Changes only; issuing the same result twice adds nothing.
    events = await history.for_day(target_date.isoformat())

    # No events can mean "nothing changed" or "no predictions were ever stored for this day": say which.
    stored = await stored_predictions(target_date)

    return {
        "target_date": target_date.isoformat(), "predictions_stored": stored is not None,
        "issued_at": stored["issued_at"] if stored else None, "count": len(events), "events": events,
    }
