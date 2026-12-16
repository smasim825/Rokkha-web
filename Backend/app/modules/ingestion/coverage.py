"""What the archive holds and what it is missing, as a public, read-only summary.

Counts and dates only: no site coordinates, no storage paths, no connection details.
A "gap" is a run of calendar days with no stored value for the dataset at all (not
one site). Gaps are facts about what was stored; they are never filled in.
"""
from datetime import date, datetime, timedelta, timezone

from app.core.database import get_db
from app.modules.geospatial import repository as geo

CACHE_SECONDS = 600
MAX_GAPS = 60
_cache: dict = {"at": None, "value": None, "db": None}

# (id, collection, English name, kind, note)
DAILY = [
    ("era5_rain", "rain_daily", "Historical rainfall (ERA5)", "historical",
     "ERA5 arrives several days late. Only March to December has been collected, so every January and February is a gap."),
    ("recent_rain", "rain_recent_daily", "Recent rain (GFS analysis)", "modelled",
     "A short rolling window of recent days, not a long record."),
    ("glofas_river", "river_discharge_daily", "River flow (GloFAS)", "modelled",
     "A model estimate at river grid cells, not a gauge reading."),
]


def gaps(days: list[date]) -> list[dict]:
    """Runs of missing calendar days between the first and last stored day."""

    out = []

    for before, after in zip(days, days[1:]):
        missing = (after - before).days - 1

        if missing > 0:
            out.append({"from": (before + timedelta(days=1)).isoformat(), "to": (after - timedelta(days=1)).isoformat(), "days": missing})

    return out


def _summary(days: list[date]) -> dict:

    if not days:
        return {"first_date": None, "last_date": None, "days_stored": 0, "span_days": 0, "missing_days": 0, "gap_count": 0, "gaps": []}

    found = gaps(days)
    span = (days[-1] - days[0]).days + 1

    return {
        "first_date": days[0].isoformat(), "last_date": days[-1].isoformat(), "days_stored": len(days), "span_days": span,
        "missing_days": span - len(days), "gap_count": len(found),
        # The most recent gaps first; the count above is always the full number.
        "gaps": found[-MAX_GAPS:][::-1],
    }


async def _daily(item) -> dict:

    key, collection, name, kind, note = item
    db = get_db()
    cursor = await db[collection].aggregate([{"$group": {"_id": "$date"}}, {"$sort": {"_id": 1}}])
    dates = await cursor.to_list(length=None)
    days = sorted({d["_id"].date() if isinstance(d["_id"], datetime) else date.fromisoformat(str(d["_id"])[:10]) for d in dates if d["_id"]})
    sites = len(await db[collection].distinct("site_id"))

    return {"id": key, "name": name, "kind": kind, "sites": sites, "note": note, **_summary(days)}


async def _forecast() -> dict:

    db = get_db()
    latest = await db["rain_forecast_hourly"].find_one({}, {"_id": 0, "fetched_at": 1}, sort=[("fetched_at", -1)])
    sites = len(await db["rain_forecast_hourly"].distinct("site_id"))
    fetched = latest["fetched_at"] if latest else None

    return {
        "id": "gfs_forecast", "name": "Rain forecast (GFS)", "kind": "forecast", "sites": sites,
        "latest_fetched_at": fetched.replace(tzinfo=timezone.utc).isoformat() if isinstance(fetched, datetime) else None,
        "history_kept": False,
        "note": "Only the latest forecast is kept. Earlier forecasts are replaced, so past forecasts cannot be compared with what happened.",
    }


def _satellite() -> dict:

    data = geo.get_satellite_observations()
    days = sorted({date.fromisoformat(row[0]) for district in data["districts"] for row in district["rows"]})
    seen_months = {d.strftime("%Y-%m") for d in days}
    months = [m for m in data["months"] if m <= days[-1].strftime("%Y-%m")] if days else []

    return {
        "id": "sentinel1", "name": "Satellite flood passes (Sentinel-1)", "kind": "observed",
        "districts": len(data["districts"]), "passes_days": len(days),
        "first_date": days[0].isoformat() if days else None, "last_date": days[-1].isoformat() if days else None,
        "months_without_a_pass": [m for m in months if m not in seen_months],
        "skipped_scenes": len(data.get("skipped_scenes", [])),
        "file_built_on": data.get("generated_on"),
        "note": "A pass happens every few days and may miss a short flood. A district with no pass is unobserved, not dry.",
    }


async def build() -> dict:

    # Counting every stored day is slow on a large archive, so the answer is reused for a few minutes.
    now = datetime.now(timezone.utc)
    db = get_db()

    if _cache["value"] is not None and _cache["db"] is db and (now - _cache["at"]).total_seconds() < CACHE_SECONDS:
        return _cache["value"]

    datasets = [await _daily(item) for item in DAILY] + [await _forecast(), _satellite()]
    value = {"generated_at": now.isoformat(), "datasets": datasets}
    _cache.update(at=now, value=value, db=db)

    return value
