"""An audit trail of alert changes. Written when predictions are re-issued, never on read.

Only real changes are recorded, so issuing the same result twice adds nothing."""
from datetime import datetime

from app.core.database import get_db
from app.modules.alerts.policy import change_kind

EVENTS = "alert_events"


def events_between(previous: list[dict], current: list[dict], at: datetime) -> list[dict]:
    """The level changes from the previous predictions of one target day to the new ones."""

    before = {p["pcode"]: p.get("alert_level") for p in previous}
    out = []

    for p in current:
        kind = change_kind(before.get(p["pcode"]), p.get("alert_level"))

        if kind is None:
            continue

        out.append({
            "alert_id": f"{p['pcode']}|{p['target_date']}",
            "pcode": p["pcode"], "name": p["name"], "target_date": p["target_date"],
            "change": kind, "from_level": before.get(p["pcode"]), "to_level": p.get("alert_level"),
            "probability": p.get("probability"), "model_version": p.get("model_version"), "at": at,
        })

    return out


async def record(previous: list[dict], current: list[dict], at: datetime) -> int:

    events = events_between(previous, current, at)

    if events:
        await get_db()[EVENTS].insert_many(events)

    return len(events)


async def for_day(target_date: str) -> list[dict]:

    cursor = get_db()[EVENTS].find({"target_date": target_date}, {"_id": 0}).sort([("at", 1), ("pcode", 1)])

    return [event async for event in cursor]
