"""
Official FFWC (BWDB) station water levels and station forecasts, read from FFWC's two public tables.

These are ordinary public pages (no login, no key). The FFWC API at api.ffwc.gov.bd needs registration and is not used.

Rules:
  * numbers are FFWC's. Rokkha computes nothing from them except the margin to FFWC's own danger level,
    and they are never fed into Rokkha's district model;
  * "-" and "0.00" are missing (the table prints 0.00 for stations with no reading), never a level of zero;
  * the table's own date decides whether a reading is stale; a failed refresh serves the last good copy and says so;
  * a page that does not look like the table is an error, not data.
"""
import asyncio
import re
import time
from datetime import date, datetime, timedelta, timezone

import httpx

from app.core.config import settings
from app.modules.hydro import stations as S

OBSERVED_URL = "http://old.ffwc.gov.bd/ffwc_charts/waterlevelobs.php"
FORECAST_URL = "http://old.ffwc.gov.bd/ffwc_charts/waterlevelfcast.php"
TTL_SECONDS = 30 * 60
RETRY_SECONDS = 5 * 60
DHAKA = timezone(timedelta(hours=6))

_transport: httpx.AsyncBaseTransport | None = None
_cache: dict = {"data": None, "good_at": 0.0, "tried_at": None, "error": False}
_lock = asyncio.Lock()


def _level(raw: str) -> float | None:
    if not re.fullmatch(r"-?\d+(\.\d+)?", raw.strip()):
        return None
    value = float(raw)
    return value if value != 0 else None


def _day(table_date: str, column: str) -> str:
    """'24-08' next to a table dated 2024-08-23 is 2024-08-24. Forecast columns run past the table date."""
    d, m = (int(x) for x in column.split("-"))
    table = date.fromisoformat(table_date)
    options = [date(y, m, d) for y in (table.year - 1, table.year, table.year + 1)]
    return min(options, key=lambda x: abs((x - table).days)).isoformat()


def parse_observed(html: str) -> dict:
    parsed = S.parse_ffwc_water_level_table(html, "observed")
    days = [_day(parsed["table_date"], c) for c in parsed["columns"]]
    stations = [{
        "station": s["station"], "river": s["river"], "basin": s["basin"], "danger_level_m": s["danger_level_mmsl"],
        "observed": [{"date": day, "level_m": _level(v)} for day, v in zip(days, s["values"])],
    } for s in parsed["stations"]]
    return {"table_date": parsed["table_date"], "stations": stations}


def parse_forecast(html: str) -> dict:
    """{"table_date", "stations": {name: [{date, lead_days, level_m}]}}. Empty when FFWC publishes no forecast columns."""
    parsed = S.parse_ffwc_water_level_table(html, "forecast")
    observed = re.search(r"colspan=['\"]?(\d+)['\"]?[^>]*>\s*WL - Observe", html, re.I)
    if not observed:
        raise S.SourceFormatError("observed column count not stated")
    n = int(observed.group(1))
    columns = parsed["columns"]
    if len(columns) <= n:
        return {"table_date": parsed["table_date"], "stations": {}}
    days = [_day(parsed["table_date"], c) for c in columns]
    last = date.fromisoformat(days[n - 1])
    out = {}
    for s in parsed["stations"]:
        if len(s["values"]) != len(columns):
            continue  # a short or long row cannot be aligned to dates
        points = [{"date": day, "lead_days": (date.fromisoformat(day) - last).days, "level_m": _level(v)}
                  for day, v in zip(days[n:], s["values"][n:])]
        if any(p["level_m"] is not None for p in points):
            out[s["station"]] = points
    return {"table_date": parsed["table_date"], "stations": out}


async def _fetch() -> dict:
    headers = {"User-Agent": "rokkha-ffwc-reader/1.0 (read-only, cached)"}
    async with httpx.AsyncClient(timeout=15, headers=headers, follow_redirects=True, transport=_transport) as client:
        obs, fc = await asyncio.gather(client.get(OBSERVED_URL), client.get(FORECAST_URL), return_exceptions=True)
    if isinstance(obs, BaseException):
        raise obs
    obs.raise_for_status()
    data = parse_observed(obs.text)
    forecast, forecast_status = {"table_date": None, "stations": {}}, "unavailable"
    try:
        if isinstance(fc, BaseException):
            raise fc
        fc.raise_for_status()
        forecast = parse_forecast(fc.text)
        forecast_status = "published" if forecast["stations"] else "not_published"
    except (httpx.HTTPError, S.SourceFormatError, ValueError):
        pass  # the readings are still good; the forecast is reported as unavailable
    for station in data["stations"]:
        station["forecast"] = forecast["stations"].get(station["station"], [])
    return {**data, "forecast_status": forecast_status, "forecast_table_date": forecast["table_date"],
            "fetched_at": datetime.now(timezone.utc).isoformat()}


def _present(now: datetime) -> dict:
    base = {
        "source": "Flood Forecasting and Warning Centre (FFWC), Bangladesh Water Development Board",
        "source_urls": {"observed": OBSERVED_URL, "forecast": FORECAST_URL},
        "unit": "m above mean sea level",
        "model_note": "Official FFWC station data. Separate from Rokkha's district flood model, which does not use it.",
    }
    data = _cache["data"]
    if data is None:
        return {**base, "status": "unavailable", "stations": [], "table_date": None, "fetched_at": None,
                "served_from_cache": False, "forecast_status": "unavailable", "forecast_table_date": None,
                "counts": {"stations": 0, "with_reading": 0, "with_forecast": 0}}
    today = now.astimezone(DHAKA).date()
    stations = []
    for s in data["stations"]:
        readings = [o for o in s["observed"] if o["level_m"] is not None]
        latest = max(readings, key=lambda o: o["date"]) if readings else None
        forecast = [p for p in s["forecast"] if p["date"] >= today.isoformat()]
        stations.append({
            **s, "forecast": forecast, "latest": latest,
            "below_danger_m": round(s["danger_level_m"] - latest["level_m"], 2) if latest else None,
            "reading_status": "missing" if not latest else "stale" if (today - date.fromisoformat(latest["date"])).days > 1 else "current",
        })
    age = (today - date.fromisoformat(data["table_date"])).days
    with_forecast = sum(1 for s in stations if s["forecast"])
    forecast_status = data["forecast_status"]
    if forecast_status == "published" and not with_forecast:
        forecast_status = "expired"
    return {
        **base, "status": "stale" if age > 1 else "current", "table_date": data["table_date"], "age_days": age,
        "fetched_at": data["fetched_at"], "served_from_cache": _cache["error"],
        "forecast_status": forecast_status, "forecast_table_date": data["forecast_table_date"],
        "counts": {"stations": len(stations), "with_reading": sum(1 for s in stations if s["latest"]), "with_forecast": with_forecast},
        "stations": stations,
    }


async def levels(now: datetime | None = None) -> dict:
    now = now or datetime.now(timezone.utc)
    if not settings.FFWC_PUBLIC_TABLES:
        return {**_present(now), "status": "disabled", "stations": []}
    async with _lock:
        clock = time.monotonic()
        tried = _cache["tried_at"]
        wait = RETRY_SECONDS if _cache["error"] else TTL_SECONDS
        if tried is None or clock - tried >= wait:
            _cache["tried_at"] = clock
            try:
                _cache["data"], _cache["error"] = await _fetch(), False
            except (httpx.HTTPError, S.SourceFormatError, ValueError):
                _cache["error"] = True
    return _present(now)
