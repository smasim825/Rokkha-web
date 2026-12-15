"""
One picture for every screen: the day, district levels and chance, alerts, satellite, rain and rivers.

Demo mode answers from the simulated monsoon week (world.py) and labels every answer `simulated`.
Live mode answers from the real model's stored predictions and never mixes in simulated numbers.
"""

from datetime import date

from app.modules.prediction.service import stored_predictions
from app.modules.scenario import clock, data, derived, levels
from app.modules.scenario.world import OFFSETS, shift, world

DISCLAIMER = {
    "en": "Rokkha is not an official warning. In danger call 999; for flood information call 1090.",
    "bn": "রক্ষা সরকারি সতর্কবার্তা নয়। বিপদে ৯৯৯ নম্বরে, বন্যার তথ্যের জন্য ১০৯০ নম্বরে কল করুন।",
}
MAX_STATED = 0.95  # above this the wording says "more than 95%"


def _meta(mode: str, today: date) -> dict:

    return {
        "mode": mode,
        "simulated": mode == clock.DEMO,
        "today": today.isoformat(),
        "start": shift(today, OFFSETS[0]).isoformat(),
        "end": shift(today, OFFSETS[-1]).isoformat(),
        "thresholds": data.thresholds(),
        "levels": levels.WORDS,
        "disclaimer": DISCLAIMER,
    }


async def _live_day(day: date, today: date) -> dict:

    stored = await stored_predictions(day)
    rows = []
    for p in (stored or {}).get("predictions", []):
        row = {k: v for k, v in p.items() if k != "_id"}
        row["target_date"] = str(row["target_date"])
        row["level"] = levels.from_prediction(row)
        rows.append(row)

    return {"date": day.isoformat(), "offset": (day - today).days, "predictions": rows, "counts": levels.counts(rows)}


async def window() -> dict:

    """The whole week at once (the map's day strip needs every day's counts)."""

    mode = await clock.mode()
    today = clock.today_for(mode)

    if mode == clock.DEMO:
        w = world(today)
        days = [w.days[shift(today, o)] for o in OFFSETS]
        before = w.days[shift(today, OFFSETS[0] - 1)]
        issued = w.issued_at
    else:
        days = [await _live_day(shift(today, o), today) for o in OFFSETS]
        before = await _live_day(shift(today, OFFSETS[0] - 1), today)
        issued = next((p.get("issued_at") for d in days for p in d["predictions"] if p.get("issued_at")), None)

    return {**_meta(mode, today), "issued_at": issued, "days": days, "before": before}


def _alert(row: dict, simulated: bool) -> dict:

    title = "Flood danger" if row["level"] == levels.DANGER else "Get ready for flooding"
    chance = "more than 95%" if row["probability"] > MAX_STATED else f"{row['probability']:.0%}"

    # What the number is: the chance that a Sentinel-1 pass sees unusual flooding in the district that day.
    # A simulated week is never described as the real model.
    source = ("Simulated scenario, not a real forecast. Not an official warning." if simulated
              else "Rokkha flood model. Not an official warning.")

    return {
        "alert_id": f"{row['pcode']}|{row['target_date']}",
        "level": row["alert_level"],
        "district": {"pcode": row["pcode"], "name": row["name"], "division": row["division"]},
        "target_date": row["target_date"],
        "probability": row["probability"],
        "message": (f"{title} in {row['name']} on {row['target_date']}: the model puts the chance that a satellite "
                    f"pass will observe unusual flooding in this district at {chance}. "
                    f"District-level estimate, not for a house or road. {source}"),
        "issued_at": row.get("issued_at"),
        "simulated": simulated,
    }


async def day_view(day: date) -> dict:

    """One day: predictions with levels, counts, alerts, and (demo) satellite, rain and facility estimates."""

    mode = await clock.mode()
    today = clock.today_for(mode)
    simulated = mode == clock.DEMO

    if simulated:
        w = world(today)
        found = w.days.get(day)
        picked = found or {"date": day.isoformat(), "offset": (day - today).days, "predictions": [], "counts": levels.counts([])}
        satellite = w.satellite(day) if found else []
        rain = w.rain_forecast(day) if found else []
        facilities = {d["pcode"]: w.facilities(d["pcode"], day) for d in data.districts()} if found else {}
    else:
        picked = await _live_day(day, today)
        satellite, rain, facilities = None, None, None  # live layers come from their own endpoints

    flagged = sorted((r for r in picked["predictions"] if r["level"] in (levels.DANGER, levels.GET_READY)),
                     key=lambda r: -r["probability"])

    return {
        **_meta(mode, today),
        **picked,
        "alerts": [_alert(r, simulated) for r in flagged],
        "satellite": satellite,
        "rain": rain,
        "facilities": facilities,
    }


async def rivers() -> dict:

    mode = await clock.mode()
    today = clock.today_for(mode)

    return {**_meta(mode, today), "stations": world(today).rivers() if mode == clock.DEMO else []}


async def probabilities(demo_on: bool, now=None) -> dict[str, float]:

    """District chance for the scenario's today: what the rescue panel colours its areas by."""

    if demo_on:
        today = clock.dhaka_today(now)
        rows = world(today).days[today]["predictions"]
    else:
        stored = await stored_predictions(clock.dhaka_today(now))
        rows = (stored or {}).get("predictions", [])

    return {row["pcode"]: row.get("probability") for row in rows}


async def shelters() -> dict:

    """Demo shelters near every demo area (empty in live mode: no real shelter list is connected)."""

    mode = await clock.mode()
    today = clock.today_for(mode)

    return {**_meta(mode, today), "shelters": list(derived.shelters(today)) if mode == clock.DEMO else []}
