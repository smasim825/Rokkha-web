"""Everything Rokkha knows about one district on one day, with where each piece comes from.

The panel and the Alerts page must tell the same story, so nothing is recomputed here: the forecast is the stored prediction
(the same document /alerts reads), the lifecycle is alerts.policy.evaluate on that document, the history is alert_events.

Rules the answer keeps (each is tested):
  * a forecast that is not stored is "unavailable", never "low risk";
  * historical hazard is a map, never a current observation;
  * modelled river discharge is never a gauge, and a regional river is never a verified local reading;
  * an input that is missing is listed in `missing`, never shown as zero;
  * every evidence item names its source, the date it describes, how fresh it is, how far it applies, and its limits.
"""
from __future__ import annotations

import math
from datetime import date, datetime, timedelta, timezone

from app.modules.alerts import history as alert_history
from app.modules.alerts import policy
from app.modules.geospatial import river_links
from app.modules.geospatial.repository import get_district_hazard_shares, get_satellite_observations
from app.modules.ingestion import freshness
from app.modules.ingestion.repository import latest_forecast_values
from app.modules.prediction.repository import daily_values, get_static
from app.modules.prediction.service import PREDICTION_LIMITATIONS, WHAT_IS_PREDICTED, stored_predictions

SATELLITE_STALE_DAYS = freshness.SATELLITE_STALE_DAYS
RIVER_CLASS_MEANING = {
    "verified_local": "A river that passes through or along this district, checked against river-network data.",
    "verified_catchment": "A river in the same catchment as this district, checked against river-network data. Not a reading taken in the district.",
    "nearby_unverified": "A river near this district that could not be matched to its network. Treat as regional.",
    "not_local": "A regional river far from this district. It says little about local water levels.",
    "unavailable": "No river link could be assessed for this district.",
}


class UnknownDistrict(LookupError):
    pass


def _item(item_id, kind, title, source, status, *, observed_at=None, describes=None, relevance, freshness_info=None,
          facts=None, limitations=None, technical=None) -> dict:
    return {
        "id": item_id, "kind": kind, "title": title, "source": source, "status": status,
        "observed_at": observed_at, "describes": describes, "relevance": relevance, "freshness": freshness_info,
        "facts": facts or {}, "limitations": limitations or [], "technical": technical or {},
    }


def _forecast_section(prediction: dict | None, target: date, thresholds) -> dict:

    base = {"target_date": target.isoformat(), "what_is_predicted": WHAT_IS_PREDICTED, "official": False}

    if prediction is None:
        return {**base, "status": "unavailable", "reason": "no_forecast_stored",
                "message": "No forecast is stored for this day. That is not a low-risk result: nothing can be said.",
                "prediction_id": None, "level": None, "probability": None}

    status = prediction.get("status", "predicted")
    common = {**base, "prediction_id": f"{prediction['pcode']}|{prediction['target_date']}", "model_version": prediction.get("model_version"),
              "issued_at": prediction.get("issued_at"), "data_through": prediction.get("data_through"),
              "recent_rain_days": prediction.get("recent_rain_days"), "input_quality": prediction.get("input_quality"),
              "thresholds": thresholds}

    if status != "predicted":
        return {**common, "status": status, "reason": prediction.get("reason"), "level": None, "probability": None,
                "message": "This district has no model forecast. That is not a low-risk result."}

    return {**common, "status": "available", "reason": None, "level": prediction.get("alert_level"),
            "probability": prediction.get("probability"), "message": None}


async def _alert_section(prediction: dict | None, target: date, pcode: str, now: datetime) -> dict:

    day = policy.evaluate_day(target, now)
    events = [e for e in await alert_history.for_day(target.isoformat()) if e.get("pcode") == pcode]

    if prediction is None or prediction.get("status", "predicted") != "predicted":
        return {"status": "unavailable", "alert_id": None, "level": None, "lifecycle": None, "day": day, "history": events,
                "message": "No forecast, so no alert decision exists for this district and day."}

    level = prediction.get("alert_level")

    if level not in ("watch", "alert"):
        return {"status": "none", "alert_id": None, "level": level, "lifecycle": None, "day": day, "history": events,
                "message": "The forecast is below the Watch line. No alert was issued."}

    lifecycle = policy.evaluate(prediction, now)

    return {"status": lifecycle["status"], "alert_id": f"{prediction['pcode']}|{prediction['target_date']}", "level": level, "lifecycle": lifecycle, "day": day,
            "history": events, "message": None}


def _rain_item(prediction, stored_rain, target) -> dict:

    source = "ERA5 reanalysis (ECMWF) via Open-Meteo; the newest days from the GFS analysis"
    limits = ["One grid point for the district, not an average over its area.",
              "Reanalysis and weather-model rain, not a rain-gauge reading.",
              "Rain alone does not decide flooding: rivers, drainage and tides matter."]

    if prediction and prediction.get("features"):
        f, q = prediction["features"], (prediction.get("input_quality") or {}).get("rain", {})
        recorded = prediction.get("input_quality") is not None
        last = q.get("last_day")
        age = (target - date.fromisoformat(last)).days if last else None
        gfs = q.get("days_filled_from_gfs") or prediction.get("recent_rain_days") or 0
        return _item("rain", "observed_model", "Recent rain", source, "available" if last or not recorded else "unknown", observed_at=last,
                     describes="Rain totals before the target day, as used by the forecast", relevance="district rain point",
                     freshness_info={"age_days_at_target": age, "days_from_gfs_analysis": gfs, "age_recorded": recorded},
                     facts={"rain_1d_mm": f.get("rain_1d"), "rain_3d_mm": f.get("rain_3d"), "rain_7d_mm": f.get("rain_7d"),
                            "rain_14d_mm": f.get("rain_14d"), "rain_30d_mm": f.get("rain_30d")},
                     limitations=limits + (["The newest days come from a weather-model analysis, not the reanalysis the model learned from."] if gfs else [])
                     + ([] if recorded else ["This forecast was issued before the age of its inputs was recorded, so the last rain day is not known."]),
                     technical={"data_class": "reanalysis_rain", "used_in_forecast": True})

    if stored_rain:
        days = sorted(d for d, v in stored_rain.items() if v is not None)
        return _item("rain", "observed_model", "Recent rain", source, "available", observed_at=days[-1].isoformat(),
                     describes="Latest stored rain (no forecast is stored for this day)", relevance="district rain point",
                     freshness_info={"age_days_at_target": (target - days[-1]).days},
                     facts={"rain_7d_mm": round(sum(stored_rain[d] for d in days if d >= days[-1] - timedelta(days=6)), 1)},
                     limitations=limits, technical={"data_class": "reanalysis_rain", "used_in_forecast": False})

    return _item("rain", "observed_model", "Recent rain", source, "missing", relevance="district rain point",
                 limitations=["No rain is stored for this district before this day. That does not mean it did not rain."] + limits)


def _river_item(prediction, link) -> dict:

    cls = (link or {}).get("class")
    f = (prediction or {}).get("features") or {}
    q = ((prediction or {}).get("input_quality") or {}).get("river", {})
    log_flow = f.get("river_log_discharge")
    flow = None if log_flow is None or (isinstance(log_flow, float) and math.isnan(log_flow)) else round(10 ** log_flow, 1)
    local = cls == "verified_local"

    limits = ["Modelled flow (GloFAS) at a river grid cell. It is not a gauge reading, and no BWDB or FFWC reading is used.",
              RIVER_CLASS_MEANING.get(cls, "The river link has not been assessed.")]
    if not local:
        limits.append("This is a regional river, not a verified local reading for this district.")

    recorded = (prediction or {}).get("input_quality") is not None
    if not recorded and flow is not None:
        limits.append("This forecast was issued before the age of its inputs was recorded, so the date of this reading is not known.")

    if flow is None and not q.get("last_day"):
        status = "missing"
    elif q.get("days_behind"):
        status = "stale"
    else:
        status = "available"

    return _item("river", "modelled", "River flow (modelled)", "GloFAS (Copernicus EMS) via Open-Meteo Flood API", status,
                 observed_at=q.get("last_day"), describes="Modelled river discharge at the nearest river grid cell",
                 relevance="local river" if local else "regional river, not a local reading",
                 freshness_info={"days_behind_yesterday": q.get("days_behind"), "age_recorded": recorded},
                 facts={"discharge_m3s": flow, "change_3d": f.get("river_change_3d"), "versus_30d_mean": f.get("river_vs_30d_mean"),
                        "river_link_class": cls, "distance_km": (link or {}).get("distance_km"),
                        "river_site": (link or {}).get("site_name")},
                 limitations=limits, technical={"data_class": "modelled_river_discharge", "link": link, "used_in_forecast": bool(prediction and prediction.get("features"))})


def _satellite_item(pcode, target) -> dict:

    source = "Copernicus GFM flood observations from Sentinel-1 radar"
    limits = ["A pass happens every few days and can miss a short flood.",
              "Radar largely cannot see water between buildings, so city waterlogging is missed.",
              "A district with no recent pass is unobserved, not dry."]

    data = get_satellite_observations()
    rule = data.get("label_rule", {})
    district = next((d for d in data["districts"] if d["pcode"] == pcode), None)
    rows = [r for r in (district or {"rows": []})["rows"] if r[0] <= target.isoformat()]

    if not rows:
        return _item("satellite", "observed", "Satellite flood passes", source, "missing", relevance="district-wide",
                     limitations=["No labelled pass is stored for this district before this day."] + limits)

    seen = [r for r in rows if r[1] >= rule.get("min_observed_share", 0.5)]
    last = (seen or rows)[-1]
    day, observed, flooded = date.fromisoformat(last[0]), last[1], last[2]
    age = (target - day).days
    threshold = rule.get("flooded_share_threshold")

    return _item("satellite", "observed", "Satellite flood passes", source, "stale" if age > SATELLITE_STALE_DAYS else "available",
                 observed_at=day.isoformat(), describes="Latest labelled pass before the target day", relevance="district-wide",
                 freshness_info={"age_days_at_target": age, "stale_after_days": SATELLITE_STALE_DAYS},
                 facts={"flooded_share": flooded, "observed_share": observed, "counted_as_flooded": (flooded >= threshold) if threshold is not None and observed >= rule.get("min_observed_share", 0) else None,
                        "recent_passes": [{"date": r[0], "flooded_share": r[2], "observed_share": r[1]} for r in rows[-3:]]},
                 limitations=limits, technical={"data_class": "satellite_flood_observation", "label_rule": rule, "used_in_forecast": True})


def _hazard_item(pcode) -> dict:

    shares = get_district_hazard_shares().get(pcode)
    limits = ["A fixed map of where floods could occur. It does not say that flooding is happening now.",
              "Modelled hazard, not an observation."]
    if not shares:
        return _item("hazard", "historical_hazard", "Historical flood hazard", "JRC GloFAS flood hazard maps v2.1", "missing",
                     relevance="district-wide", limitations=limits)
    return _item("hazard", "historical_hazard", "Historical flood hazard", "JRC GloFAS flood hazard maps v2.1", "static",
                 describes="Share of the district's land inside the modelled flood zone", relevance="district-wide",
                 facts={"inside_10yr_zone": shares["hazard_share_10yr"], "inside_100yr_zone": shares["hazard_share_100yr"]},
                 limitations=limits, technical={"data_class": "historical_hazard", "used_in_forecast": True})


async def _rain_forecast_item(rain_site_id, now, target) -> dict:

    source = "GFS (NOAA) via Open-Meteo GFS API"
    limits = ["A rain forecast, never an observation.",
              "It is shown beside the flood forecast but is not an input to it."]
    found = (await latest_forecast_values([rain_site_id])).get(rain_site_id)

    if not found:
        return _item("rain_forecast", "forecast", "Rain forecast, next 72 hours", source, "missing", relevance="district rain point",
                     limitations=["No rain forecast is stored."] + limits)

    fetched, values = found
    fetched_utc = fetched.replace(tzinfo=timezone.utc) if fetched.tzinfo is None else fetched

    # The stored forecast describes the 72 hours after it was fetched. For any other day it says nothing.
    if not (fetched_utc.date() <= target <= (fetched_utc + timedelta(hours=72)).date()):
        return _item("rain_forecast", "forecast", "Rain forecast, next 72 hours", source, "missing", relevance="district rain point",
                     facts={"stored_forecast_fetched_at": fetched_utc.isoformat()},
                     limitations=[f"The stored rain forecast was fetched on {fetched_utc.date().isoformat()} and does not cover {target.isoformat()}."] + limits)
    window = [v for v in values if fetched < v["valid_time"] <= fetched + timedelta(hours=72) and not v["missing"] and v["precipitation_mm"] is not None]
    age_h = round((now - fetched_utc).total_seconds() / 3600, 1)

    return _item("rain_forecast", "forecast", "Rain forecast, next 72 hours", source,
                 "available" if age_h <= freshness.FORECAST_FRESH_HOURS else "stale", observed_at=fetched_utc.isoformat(),
                 describes="Forecast rain for the 72 hours after the fetch", relevance="district rain point",
                 freshness_info={"age_hours": age_h},
                 facts={"total_mm": round(sum(v["precipitation_mm"] for v in window), 1) if window else None, "hours_covered": len(window)},
                 limitations=limits, technical={"data_class": "forecast_rain", "used_in_forecast": False})


def _trust(report: dict) -> dict:

    keep = ("source_id", "label", "status", "age_days", "latest_observation", "suitable_for_forecasting", "suitability_reason", "last_error")
    return {"readiness": report["readiness"], "sources": [{k: s.get(k) for k in keep} for s in report["sources"]]}


async def district_evidence(pcode: str, target: date, now: datetime | None = None) -> dict:

    now = now or datetime.now(timezone.utc)
    static = get_static().get(pcode)

    if static is None:
        raise UnknownDistrict(pcode)

    # The same stored documents /predictions and /alerts read.
    stored = await stored_predictions(target)
    prediction = next((p for p in (stored or {"predictions": []})["predictions"] if p["pcode"] == pcode), None)
    thresholds = (stored or {}).get("alert_thresholds")

    rain_window = None
    if prediction is None or not prediction.get("features"):
        rain_window = (await daily_values("rain_daily", "precipitation_mm", [static["rain_site_id"]], target - timedelta(days=31), target - timedelta(days=1))).get(static["rain_site_id"])
        recent = (await daily_values("rain_recent_daily", "precipitation_mm", [static["rain_site_id"]], target - timedelta(days=31), target - timedelta(days=1))).get(static["rain_site_id"], {})
        merged = {**{d: v for d, v in recent.items() if v is not None}, **{d: v for d, v in (rain_window or {}).items() if v is not None}}
        rain_window = merged or None

    items = [
        _rain_item(prediction, rain_window, target),
        _river_item(prediction, river_links.link_for(pcode)),
        _satellite_item(pcode, target),
        _hazard_item(pcode),
        await _rain_forecast_item(static["rain_site_id"], now, target),
    ]

    trust = _trust(await freshness.build(now))

    return {
        "district": {"pcode": pcode, "name": static["name"], "division": static["division"], "forecast_supported": bool(static["labelled"])},
        "target_date": target.isoformat(),
        "generated_at": now,
        "forecast": _forecast_section(prediction, target, thresholds),
        "alert": await _alert_section(prediction, target, pcode, now),
        "evidence": items,
        "missing": [i["id"] for i in items if i["status"] == "missing"],
        "data_trust": trust,
        "limitations": PREDICTION_LIMITATIONS,
        "source": policy.SOURCE,
    }
