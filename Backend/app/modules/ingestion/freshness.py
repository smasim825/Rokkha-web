"""How current and how complete each environmental input is, per source, as a read-only answer.

One threshold would be wrong for every source, so each has its own: ERA5 is about 6 days behind real time by design, so being
6 days behind is normal for it and being 9 days behind is not; the GFS forecast is replaced every day, so hours matter;
Sentinel-1 flood passes arrive every few days and a quarter of the year may have none; the hazard maps never change.

Nothing here is invented: every number is read from what is stored. A source with nothing stored is "missing", never "fresh",
and a missing input is never reported as a zero or as low risk.
"""
from __future__ import annotations

from datetime import date, datetime, timedelta, timezone

from app.core.database import get_db
from app.modules.geospatial import repository as geo
from app.modules.ingestion.repository import get_sites, list_runs
from app.modules.ingestion.validation import PROCESSING_VERSION

WINDOW_DAYS = 30
MAX_PERIODS = 5

# One entry per source. `lag` = days behind today that a healthy source is expected to be; `slack` = extra days tolerated
# before it is called stale; `kinds` = the ingestion run kinds that feed it.
DAILY_SOURCES = {
    "era5_rain": dict(
        collection="rain_daily", label="Historical rainfall (ERA5 reanalysis)", data_class="reanalysis_rain", measure="rain",
        kinds={"rain_history"}, lag=6, slack=2, required_by_model=True,
        note="ERA5 reaches the archive about 5-6 days late. It is modelled rain, not a rain-gauge reading.",
    ),
    "gfs_recent_rain": dict(
        collection="rain_recent_daily", label="Recent rain (GFS analysis)", data_class="weather_model_analysis", measure="rain",
        kinds={"rain_recent"}, lag=1, slack=1, window=7, required_by_model=True,
        note="Fills the days ERA5 has not delivered yet. Modelled rain for finished days, not a gauge.",
    ),
    "glofas_river": dict(
        collection="river_discharge_daily", label="River flow (GloFAS)", data_class="modelled_river_discharge", measure="river_discharge",
        kinds={"river_history", "river_forecast"}, lag=1, slack=2, required_by_model=False,
        note="Modelled discharge at river grid cells, not a gauge. The model runs without it, with less skill.",
    ),
}
FORECAST_FRESH_HOURS = 36
SATELLITE_STALE_DAYS = 14


def _utc(value):
    if isinstance(value, datetime):
        return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)
    return None


def _day(value) -> date | None:
    moment = _utc(value)
    return moment.date() if moment else None


def periods(days: list[date], expected: list[date]) -> list[dict]:
    """Runs of consecutive calendar days in `expected` that are not in `days`."""

    have, out, current = set(days), [], None
    for d in expected:
        if d in have:
            current = None
        elif current and (d - current["_last"]).days == 1:
            current["_last"] = d
            current["days"] += 1
        else:
            current = {"from": d, "_last": d, "days": 1}
            out.append(current)
    return [{"from": p["from"].isoformat(), "to": p["_last"].isoformat(), "days": p["days"]} for p in out]


def judge(latest: date | None, today: date, lag: int, slack: int) -> tuple[str, int | None, date]:
    """-> (status, age in days, latest date expected). Status is fresh / stale / missing."""

    expected = today - timedelta(days=lag)
    if latest is None:
        return "missing", None, expected
    return ("fresh" if latest >= expected - timedelta(days=slack) else "stale"), (today - latest).days, expected


def _run_facts(runs: list[dict], kinds: set[str]) -> dict:
    mine = [r for r in runs if r.get("kind") in kinds]
    ok = next((r for r in mine if r.get("status") == "completed"), None)
    bad = next((r for r in mine if r.get("status") in ("failed", "paused_budget")), None)
    last_ok = _utc(ok.get("finished_at")) if ok else None
    last_bad = _utc(bad.get("finished_at")) if bad else None
    error = None
    if bad:
        error = {"at": last_bad.isoformat() if last_bad else None, "status": bad["status"], "message": (bad.get("message") or "")[:300],
                 "after_last_success": bool(last_ok is None or (last_bad and last_bad > last_ok))}
    return {"last_successful_ingestion": last_ok.isoformat() if last_ok else None, "last_error": error}


async def _daily_source(key: str, spec: dict, today: date, runs: list[dict]) -> dict:

    db = get_db()
    collection = db[spec["collection"]]
    sites = [s["site_id"] for s in get_sites() if spec["measure"] in s["measures"]]

    # The newest day that holds a real value (a "missing" document means the source had none).
    newest = await collection.find_one({"missing": False}, {"date": 1}, sort=[("date", -1)])
    latest = _day(newest["date"]) if newest else None

    status, age, expected_latest = judge(latest, today, spec["lag"], spec["slack"])

    # Coverage over the last WINDOW_DAYS days that the source should already have delivered.
    window_end = expected_latest
    # A rolling source (GFS recent days) only has to cover the days ERA5 has not delivered, so its window is short.
    days = spec.get("window", WINDOW_DAYS)
    window = [window_end - timedelta(days=k) for k in range(days - 1, -1, -1)]
    cursor = await collection.aggregate([
        {"$match": {"missing": False, "site_id": {"$in": sites},
                    "date": {"$gte": datetime.combine(window[0], datetime.min.time()), "$lte": datetime.combine(window[-1], datetime.min.time())}}},
        {"$group": {"_id": "$date", "sites": {"$sum": 1}}},
    ])
    per_day = {_day(row["_id"]): row["sites"] for row in await cursor.to_list(length=None)}

    expected_values = len(sites) * len(window)
    actual_values = sum(min(n, len(sites)) for n in per_day.values())
    complete_days = [d for d, n in per_day.items() if n >= len(sites)]

    since = datetime.combine(window[0], datetime.min.time())
    flagged = await collection.count_documents({"date": {"$gte": since}, "validation.status": "flagged"})
    unvalidated = await collection.count_documents({"date": {"$gte": since}, "validation": {"$exists": False}})
    held = await db["ingestion_quarantine"].count_documents({
        "ingestion_kind": {"$in": sorted(spec["kinds"])}, "rejected_at": {"$gte": datetime.now(timezone.utc) - timedelta(days=WINDOW_DAYS)}})

    ratio = round(actual_values / expected_values, 3) if expected_values else None

    if status == "missing":
        suitable, reason = False, "Nothing is stored for this source."
    elif status == "stale":
        suitable, reason = False, f"Latest value is {age} days old; about {expected_latest.isoformat()} was expected."
    elif ratio is not None and ratio < 0.9:
        suitable, reason = False, f"Only {round(ratio * 100)}% of expected site-days in the last {days} days are stored."
    else:
        suitable, reason = True, "Current and nearly complete."

    return {
        "source_id": key, "label": spec["label"], "data_class": spec["data_class"], "kind": "observed_or_modelled_history",
        "status": status, "latest_observation": latest.isoformat() if latest else None, "age_days": age,
        "expected_latest_observation": expected_latest.isoformat(),
        "typical_lag_days": spec["lag"],
        "coverage": {
            "window_days": days, "window_from": window[0].isoformat(), "window_to": window[-1].isoformat(),
            "sites_expected": len(sites), "values_expected": expected_values, "values_stored": actual_values, "ratio": ratio,
            "complete_days": len(complete_days),
            "missing_periods": periods(complete_days, window)[-MAX_PERIODS:][::-1],
        },
        "validation": {"flagged_in_window": flagged, "quarantined_in_window": held, "stored_without_validation_in_window": unvalidated,
                       "processing_version": PROCESSING_VERSION},
        **_run_facts(runs, spec["kinds"]),
        "required_by_model": spec["required_by_model"],
        "suitable_for_forecasting": suitable, "suitability_reason": reason,
        "note": spec["note"],
    }


async def _forecast_source(now: datetime, runs: list[dict]) -> dict:

    db = get_db()
    collection = db["rain_forecast_hourly"]
    newest = await collection.find_one({}, {"fetched_at": 1}, sort=[("fetched_at", -1)])
    fetched = _utc(newest["fetched_at"]) if newest else None
    age_hours = round((now - fetched).total_seconds() / 3600, 1) if fetched else None

    horizon = None
    if fetched:
        last = await collection.find_one({"fetched_at": newest["fetched_at"], "missing": False}, {"valid_time": 1}, sort=[("valid_time", -1)])
        horizon = _utc(last["valid_time"]) if last else None

    status = "missing" if fetched is None else "fresh" if age_hours <= FORECAST_FRESH_HOURS else "stale"
    covered_hours = round((horizon - now).total_seconds() / 3600) if horizon else None

    return {
        "source_id": "gfs_rain_forecast", "label": "Rain forecast (GFS)", "data_class": "forecast_rain", "kind": "forecast",
        "status": status, "latest_observation": None, "latest_fetch": fetched.isoformat() if fetched else None, "age_hours": age_hours,
        "forecast_hours_ahead": covered_hours,
        "coverage": {"sites_with_forecast": len(await collection.distinct("site_id"))},
        **_run_facts(runs, {"rain_forecast"}),
        "required_by_model": False,
        "suitable_for_forecasting": False,
        "suitability_reason": "A rain forecast is not an input to the stored flood forecast. It is shown beside it as a separate, forward-looking layer.",
        "note": "Only the latest fetch is kept. It is a forecast, never an observation.",
    }


def _satellite_source(today: date) -> dict:

    data = geo.get_satellite_observations()
    days = sorted({date.fromisoformat(row[0]) for district in data["districts"] for row in district["rows"]})
    latest = days[-1] if days else None
    age = (today - latest).days if latest else None
    status = "missing" if latest is None else "fresh" if age <= SATELLITE_STALE_DAYS else "stale"

    return {
        "source_id": "sentinel1_flood_passes", "label": "Satellite flood passes (Sentinel-1)", "data_class": "satellite_flood_observation",
        "kind": "observed", "status": status, "latest_observation": latest.isoformat() if latest else None, "age_days": age,
        "typical_lag_days": None, "file_built_on": data.get("generated_on"),
        "coverage": {"districts": len(data["districts"]), "pass_days_total": len(days)},
        "last_successful_ingestion": None, "last_error": None,
        "required_by_model": False,
        "suitable_for_forecasting": status == "fresh",
        "suitability_reason": ("The latest pass is recent." if status == "fresh" else
                               f"The latest labelled pass is {age} days old, so 'recent flooding' features are out of date." if latest else
                               "No labelled passes are stored."),
        "note": "A pass happens every few days and can miss a short flood. A district with no pass is unobserved, not dry. "
                "The file is rebuilt offline by a script, not by the ingestion runs.",
    }


def _hazard_source() -> dict:

    return {
        "source_id": "jrc_flood_hazard", "label": "Historical flood hazard (JRC)", "data_class": "historical_hazard", "kind": "static",
        "status": "static", "latest_observation": None, "age_days": None,
        "last_successful_ingestion": None, "last_error": None, "required_by_model": True,
        "suitable_for_forecasting": True,
        "suitability_reason": "A fixed map of where floods could occur. It never changes, and it is not a current observation.",
        "note": "Share of each district inside modelled 10-year and 100-year river-flood zones.",
    }


def _readiness(sources: dict, today: date) -> dict:
    """Could a forecast for today be built from what is stored, and how good would its inputs be?"""

    era5, recent, river, sat = sources["era5_rain"], sources["gfs_recent_rain"], sources["glofas_river"], sources["sentinel1_flood_passes"]
    dates = [date.fromisoformat(s["latest_observation"]) for s in (era5, recent) if s["latest_observation"]]
    rain_through = max(dates) if dates else None
    needed = today - timedelta(days=1)

    problems = []
    if rain_through is None:
        problems.append("No rainfall is stored.")
    elif rain_through < needed:
        problems.append(f"Rain is stored only through {rain_through.isoformat()}; a forecast for today needs {needed.isoformat()}.")
    reduced = []
    if river["status"] != "fresh":
        reduced.append("river flow is " + ("missing" if river["status"] == "missing" else "out of date"))
    if sat["status"] != "fresh":
        reduced.append("satellite passes are " + ("missing" if sat["status"] == "missing" else "out of date"))

    return {
        "target_date": today.isoformat(), "rain_stored_through": rain_through.isoformat() if rain_through else None,
        "can_forecast": not problems,
        "problems": problems,
        "reduced_inputs": reduced,
        "summary": ("A forecast cannot be built from the stored rainfall. " + " ".join(problems)) if problems else
                   ("A forecast can be built." + (f" Its inputs are reduced: {'; '.join(reduced)}." if reduced else " All inputs are current.")),
    }


async def build(now: datetime | None = None) -> dict:

    now = now or datetime.now(timezone.utc)
    today = now.date()
    runs = await list_runs(300)

    sources = {key: await _daily_source(key, spec, today, runs) for key, spec in DAILY_SOURCES.items()}
    sources["gfs_rain_forecast"] = await _forecast_source(now, runs)
    sources["sentinel1_flood_passes"] = _satellite_source(today)
    sources["jrc_flood_hazard"] = _hazard_source()

    return {
        "generated_at": now.isoformat(), "processing_version": PROCESSING_VERSION,
        "readiness": _readiness(sources, today),
        "sources": list(sources.values()),
        "note": "Status is judged per source against its own expected delay. 'missing' means nothing is stored, never zero.",
    }
