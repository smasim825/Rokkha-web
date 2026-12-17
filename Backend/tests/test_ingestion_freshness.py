"""Per-source freshness, coverage and forecast-readiness of the stored environmental inputs (Milestone 02)."""

import os
from datetime import date, datetime, timedelta, timezone

from pymongo import MongoClient

from app.modules.ingestion import freshness
from app.modules.ingestion.repository import get_sites

URI, DB = os.environ["MONGODB_URI"], os.environ["MONGODB_DATABASE"]
URL = "/api/v1/ingestion/freshness"
TODAY = datetime.now(timezone.utc).date()


def rain_sites():
    return [s["site_id"] for s in get_sites() if "rain" in s["measures"]]


def put(collection, docs):
    with MongoClient(URI) as mongo:
        if docs:
            mongo[DB][collection].insert_many(docs)


def rain_docs(last_day, days, sites=None, missing_days=()):
    out = []
    for site in sites or rain_sites():
        for k in range(days):
            d = last_day - timedelta(days=k)
            out.append({"_id": f"{site}|{d}", "site_id": site, "date": datetime.combine(d, datetime.min.time()),
                        "precipitation_mm": None if d in missing_days else 1.0, "missing": d in missing_days})
    return out


def source(body, key):
    return next(s for s in body["sources"] if s["source_id"] == key)


def test_nothing_stored_is_missing_not_fresh_and_cannot_forecast(client):
    body = client.get(URL).json()

    for key in ("era5_rain", "gfs_recent_rain", "glofas_river", "gfs_rain_forecast"):
        assert source(body, key)["status"] == "missing"
        assert source(body, key)["suitable_for_forecasting"] is False

    assert body["readiness"]["can_forecast"] is False
    assert "No rainfall is stored" in body["readiness"]["problems"][0]


def test_each_source_is_judged_against_its_own_expected_delay(client):
    # ERA5 six days behind is NORMAL; the GFS recent window six days behind is stale.
    put("rain_daily", rain_docs(TODAY - timedelta(days=6), 30))
    put("rain_recent_daily", rain_docs(TODAY - timedelta(days=6), 5))

    body = client.get(URL).json()
    assert source(body, "era5_rain")["status"] == "fresh"
    assert source(body, "era5_rain")["suitable_for_forecasting"] is True
    assert source(body, "gfs_recent_rain")["status"] == "stale"
    assert source(body, "gfs_recent_rain")["suitable_for_forecasting"] is False


def test_era5_nine_days_behind_is_stale(client):
    put("rain_daily", rain_docs(TODAY - timedelta(days=12), 30))
    era5 = source(client.get(URL).json(), "era5_rain")
    assert era5["status"] == "stale" and era5["age_days"] == 12
    assert "days old" in era5["suitability_reason"]


def test_coverage_counts_stored_values_and_lists_missing_periods(client):
    last = TODAY - timedelta(days=6)
    gap = {last - timedelta(days=10), last - timedelta(days=11), last - timedelta(days=12)}
    put("rain_daily", rain_docs(last, 30, missing_days=gap))

    era5 = source(client.get(URL).json(), "era5_rain")
    cov = era5["coverage"]

    assert cov["sites_expected"] == len(rain_sites()) and cov["window_days"] == 30
    assert cov["values_expected"] == cov["sites_expected"] * 30
    assert cov["values_stored"] == cov["sites_expected"] * 27
    assert cov["missing_periods"] == [{"from": min(gap).isoformat(), "to": max(gap).isoformat(), "days": 3}]
    # 27/30 = 90% is the limit: enough.
    assert era5["suitable_for_forecasting"] is True


def test_low_coverage_is_not_suitable_even_if_current(client):
    last = TODAY - timedelta(days=6)
    put("rain_daily", rain_docs(last, 10))   # 10 of 30 days

    era5 = source(client.get(URL).json(), "era5_rain")
    assert era5["status"] == "fresh"
    assert era5["suitable_for_forecasting"] is False
    assert "% of expected site-days" in era5["suitability_reason"]


def test_a_day_missing_at_the_source_is_not_counted_as_observed(client):
    last = TODAY - timedelta(days=6)
    put("rain_daily", rain_docs(last, 30, missing_days={last}))
    era5 = source(client.get(URL).json(), "era5_rain")
    # The newest real value is the day before.
    assert era5["latest_observation"] == (last - timedelta(days=1)).isoformat()


def test_validation_and_quarantine_counts_are_reported(client):
    last = TODAY - timedelta(days=6)
    docs = rain_docs(last, 3, sites=rain_sites()[:2])
    docs[0]["validation"] = {"status": "flagged", "flags": ["suspicious_high"]}
    docs[1]["validation"] = {"status": "ok", "flags": []}
    put("rain_daily", docs)
    put("ingestion_quarantine", [{"_id": "r|s|d", "ingestion_kind": "rain_history", "rejected_at": datetime.now(timezone.utc), "reasons": ["below_minimum_0"]}])

    v = source(client.get(URL).json(), "era5_rain")["validation"]
    assert v["flagged_in_window"] == 1 and v["quarantined_in_window"] == 1
    assert v["stored_without_validation_in_window"] == len(docs) - 2


def test_last_successful_ingestion_and_last_error_come_from_the_run_log(client):
    t_ok, t_bad = datetime.now(timezone.utc) - timedelta(hours=5), datetime.now(timezone.utc) - timedelta(hours=1)
    put("ingestion_runs", [
        {"_id": "a", "kind": "rain_history", "status": "completed", "started_at": t_ok, "finished_at": t_ok},
        {"_id": "b", "kind": "rain_history", "status": "failed", "message": "HTTPStatusError: 503", "started_at": t_bad, "finished_at": t_bad},
    ])
    era5 = source(client.get(URL).json(), "era5_rain")
    assert era5["last_successful_ingestion"].startswith(t_ok.isoformat()[:16])
    assert era5["last_error"]["message"] == "HTTPStatusError: 503"
    assert era5["last_error"]["after_last_success"] is True


def test_forecast_readiness_names_reduced_inputs(client):
    put("rain_daily", rain_docs(TODAY - timedelta(days=6), 30))
    put("rain_recent_daily", rain_docs(TODAY - timedelta(days=1), 5))

    ready = client.get(URL).json()["readiness"]
    assert ready["can_forecast"] is True
    assert ready["rain_stored_through"] == (TODAY - timedelta(days=1)).isoformat()
    assert any("river flow is missing" in r for r in ready["reduced_inputs"])
    assert "reduced" in ready["summary"]


def test_forecast_cannot_be_built_when_rain_stops_before_yesterday(client):
    put("rain_daily", rain_docs(TODAY - timedelta(days=6), 30))
    ready = client.get(URL).json()["readiness"]
    assert ready["can_forecast"] is False and "needs" in ready["problems"][0]


def test_static_hazard_is_never_called_fresh_or_stale(client):
    hazard = source(client.get(URL).json(), "jrc_flood_hazard")
    assert hazard["status"] == "static" and hazard["data_class"] == "historical_hazard"


def test_the_gfs_forecast_is_a_forecast_not_a_forecast_input(client):
    now = datetime.now(timezone.utc).replace(tzinfo=None, minute=0, second=0, microsecond=0)
    put("rain_forecast_hourly", [{"_id": f"s|{h}", "site_id": "district-BD3026", "fetched_at": now - timedelta(hours=2),
                                   "valid_time": now + timedelta(hours=h), "precipitation_mm": 0.1, "missing": False} for h in range(48)])
    gfs = source(client.get(URL).json(), "gfs_rain_forecast")
    assert gfs["status"] == "fresh" and gfs["data_class"] == "forecast_rain" and 2.0 <= gfs["age_hours"] < 3.1
    assert gfs["suitable_for_forecasting"] is False
    assert gfs["forecast_hours_ahead"] >= 40


def test_periods_helper_merges_consecutive_days():
    expected = [date(2026, 1, d) for d in range(1, 8)]
    got = freshness.periods([date(2026, 1, 1), date(2026, 1, 5)], expected)
    assert got == [{"from": "2026-01-02", "to": "2026-01-04", "days": 3}, {"from": "2026-01-06", "to": "2026-01-07", "days": 2}]


# ---------------- input quality on predictions ----------------

def test_input_quality_reports_the_real_age_of_each_input():
    from app.modules.prediction.service import input_quality

    target = date(2026, 8, 20)
    rain = {date(2026, 8, 19) - timedelta(days=k): 1.0 for k in range(31)}
    river = {date(2026, 8, 15): 300.0, date(2026, 8, 16): None}
    passes = [(date(2026, 8, 1), 0.2)]

    q = input_quality(target, rain, river, passes, gfs_days=4)

    assert q["rain"]["last_day"] == "2026-08-19" and q["rain"]["days_filled_from_gfs"] == 4
    assert q["river"]["last_day"] == "2026-08-15" and q["river"]["days_behind"] == 4
    assert q["satellite"]["last_pass_day"] == "2026-08-01" and q["satellite"]["days_since_last_pass"] == 19
    assert q["notes"] == ["rain_partly_from_gfs_analysis", "river_flow_not_through_yesterday"]


def test_missing_river_and_satellite_are_named_not_hidden():
    from app.modules.prediction.service import input_quality

    target = date(2026, 8, 20)
    q = input_quality(target, {date(2026, 8, 19): 1.0}, {}, [(date(2026, 6, 1), 0.1)], gfs_days=0)
    assert q["river"]["last_day"] is None and q["river"]["days_behind"] is None
    assert "river_flow_missing" in q["notes"] and "no_recent_satellite_pass" in q["notes"]
