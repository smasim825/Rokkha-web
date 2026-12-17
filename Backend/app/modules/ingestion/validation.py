"""Checks applied to every value BEFORE it is stored. Pure functions, no I/O, so each rule can be tested alone.

Three outcomes per value:
  accepted            stored, with validation.status "ok"
  accepted + flagged  stored, with a flag a reader can see ("suspicious_high"): unusual, not impossible
  rejected            NOT stored; kept in the ingestion_quarantine collection with its reasons

A missing value (None) is accepted as missing: the source said it has no value, and the day must not be asked again as if
nothing happened. It is never turned into zero. Rules are specific to each source and say why; none is a universal physical limit:

  rain (ERA5 / GFS, mm)      must be a finite number >= 0 (rain cannot be negative). Above FLAG_RAIN_DAILY_MM a daily total
                             is flagged, not rejected: it is a review flag chosen far above ordinary monsoon days, not a record.
  river (GloFAS, m3/s)       finite and >= 0. Above 10 x the site's own July-August 2020 mean (kept with each site in
                             data/ingestion/sites.json) it is flagged.
  structure (every source)   the source's location must be near the requested site (a swapped or shifted order is a
                             structural fault), the clock must be UTC, dates must be real, unique, and for observed
                             kinds not in the future or outside the asked range.
"""
from __future__ import annotations

import math
from datetime import date, datetime, timezone

PROCESSING_VERSION = "ingest-2"

# Review flags (not rejections). See the module note.
FLAG_RAIN_DAILY_MM = 800.0
FLAG_RAIN_HOURLY_MM = 200.0
FLAG_RIVER_TIMES_SITE_MEAN = 10.0

# The source returns the grid cell nearest the request; a cell further than this from the site is a fault.
MAX_GRID_OFFSET_DEG = 0.5

# What each ingestion kind IS. A reader must never see these as interchangeable.
DATA_CLASS = {
    "rain_history": "reanalysis_rain",          # ERA5: modelled rain for past days, not a gauge
    "rain_recent": "weather_model_analysis",    # GFS analysis of recent finished days
    "rain_forecast": "forecast_rain",           # GFS forecast, hourly
    "river_history": "modelled_river_discharge",
    "river_forecast": "modelled_river_discharge",
}
OBSERVED_KINDS = {"rain_history", "rain_recent", "river_history"}


class StructuralFault(ValueError):
    """The whole response for a site cannot be trusted (not just one value)."""


def check_value(kind: str, value, *, site: dict | None = None) -> tuple[str, list[str]]:
    """-> (outcome, reasons). outcome is 'ok', 'missing', 'flagged' or 'rejected'."""

    if value is None:
        return "missing", []
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        return "rejected", ["non_numeric"]
    if not math.isfinite(value):
        return "rejected", ["non_finite"]
    if value < 0:
        return "rejected", ["below_minimum_0"]

    if kind in ("rain_history", "rain_recent") and value > FLAG_RAIN_DAILY_MM:
        return "flagged", [f"suspicious_high_over_{FLAG_RAIN_DAILY_MM:g}_mm_per_day"]
    if kind == "rain_forecast" and value > FLAG_RAIN_HOURLY_MM:
        return "flagged", [f"suspicious_high_over_{FLAG_RAIN_HOURLY_MM:g}_mm_per_hour"]
    if kind in ("river_history", "river_forecast") and site is not None:
        mean = ((site.get("verification") or {}).get("mean_discharge_m3s"))
        if mean and value > FLAG_RIVER_TIMES_SITE_MEAN * mean:
            return "flagged", [f"suspicious_high_over_{FLAG_RIVER_TIMES_SITE_MEAN:g}x_site_mean"]

    return "ok", []


def check_structure(kind: str, site: dict, result, field: str, *, first: date | None = None, last: date | None = None,
                    today: date | None = None) -> list[tuple[str, float | None]]:
    """The (day, value) pairs of a daily response, or StructuralFault when the response cannot be trusted."""

    if not isinstance(result, dict):
        raise StructuralFault("response_not_an_object")

    lat, lon = result.get("latitude"), result.get("longitude")
    want_lon, want_lat = site["location"]["coordinates"]
    if not all(isinstance(v, (int, float)) and math.isfinite(v) for v in (lat, lon)):
        raise StructuralFault("grid_location_missing")
    if abs(lat - want_lat) > MAX_GRID_OFFSET_DEG or abs(lon - want_lon) > MAX_GRID_OFFSET_DEG:
        raise StructuralFault(f"grid_location_far_from_site ({lat:.2f},{lon:.2f} vs {want_lat:.2f},{want_lon:.2f})")
    if result.get("utc_offset_seconds") not in (None, 0):
        raise StructuralFault("clock_not_utc")

    body = result.get("daily")
    times, values = (body or {}).get("time"), (body or {}).get(field)
    if not isinstance(times, list) or not isinstance(values, list) or not times:
        raise StructuralFault("daily_series_missing")
    if len(times) != len(values):
        raise StructuralFault(f"series_length_mismatch ({len(times)} dates, {len(values)} values)")

    seen: set[str] = set()
    pairs = []
    for day, value in zip(times, values):
        try:
            parsed = date.fromisoformat(day)
        except (TypeError, ValueError):
            raise StructuralFault(f"bad_date ({day!r})")
        if day in seen:
            raise StructuralFault(f"duplicate_date ({day})")
        seen.add(day)
        if first and parsed < first or last and parsed > last:
            raise StructuralFault(f"date_outside_requested_range ({day})")
        if kind in OBSERVED_KINDS and today and parsed > today:
            raise StructuralFault(f"observation_dated_in_the_future ({day})")
        pairs.append((day, value))

    return pairs


def check_hourly_structure(site: dict, result, field: str) -> list[tuple[str, float | None]]:
    """The (hour, value) pairs of an hourly forecast response, or StructuralFault. Forecast hours lie in the future by design."""

    if not isinstance(result, dict):
        raise StructuralFault("response_not_an_object")

    lat, lon = result.get("latitude"), result.get("longitude")
    want_lon, want_lat = site["location"]["coordinates"]
    if not all(isinstance(v, (int, float)) and math.isfinite(v) for v in (lat, lon)):
        raise StructuralFault("grid_location_missing")
    if abs(lat - want_lat) > MAX_GRID_OFFSET_DEG or abs(lon - want_lon) > MAX_GRID_OFFSET_DEG:
        raise StructuralFault(f"grid_location_far_from_site ({lat:.2f},{lon:.2f} vs {want_lat:.2f},{want_lon:.2f})")
    if result.get("utc_offset_seconds") not in (None, 0):
        raise StructuralFault("clock_not_utc")

    body = result.get("hourly")
    times, values = (body or {}).get("time"), (body or {}).get(field)
    if not isinstance(times, list) or not isinstance(values, list) or not times:
        raise StructuralFault("hourly_series_missing")
    if len(times) != len(values):
        raise StructuralFault(f"series_length_mismatch ({len(times)} hours, {len(values)} values)")

    seen: set[str] = set()
    for hour in times:
        try:
            datetime.fromisoformat(hour)
        except (TypeError, ValueError):
            raise StructuralFault(f"bad_time ({hour!r})")
        if hour in seen:
            raise StructuralFault(f"duplicate_time ({hour})")
        seen.add(hour)

    return list(zip(times, values))


def provenance(kind: str, outcome: str, reasons: list[str]) -> dict:
    """The fields every accepted value carries, additive to the existing document."""

    return {
        "data_class": DATA_CLASS[kind],
        "ingestion_kind": kind,
        "processing_version": PROCESSING_VERSION,
        "validation": {"status": "flagged" if outcome == "flagged" else "ok" if outcome == "ok" else "missing_in_source", "flags": reasons},
    }


def quarantine_record(run_id: str, kind: str, site_id: str, when: str, value, reasons: list[str], at: datetime) -> dict:

    return {
        "_id": f"{run_id}|{site_id}|{when}", "run_id": run_id, "ingestion_kind": kind, "site_id": site_id, "when": when,
        "raw_value": repr(value)[:80], "reasons": reasons, "rejected_at": at,
    }


def utc_now() -> datetime:
    return datetime.now(timezone.utc)
