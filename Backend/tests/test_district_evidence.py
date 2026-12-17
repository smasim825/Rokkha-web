"""District evidence (/api/v1/evidence/districts/{pcode}): what is shown, how it is labelled, and that it agrees with /alerts."""
import os
from datetime import date, datetime, timedelta, timezone

import pytest
from pymongo import MongoClient

from app.modules.alerts import policy
from app.modules.evidence.service import district_evidence
from tests.test_api_prediction import DHAKA, KHULNA, SUNAMGANJ, TARGET, predict, store_rain

URL = "/api/v1/evidence/districts"
URI, DB = os.environ["MONGODB_URI"], os.environ["MONGODB_DATABASE"]


def evidence(client, pcode=SUNAMGANJ, target=TARGET):
    response = client.get(f"{URL}/{pcode}", params={"target_date": target.isoformat()})
    assert response.status_code == 200, response.text
    return response.json()


def item(body, key):
    return next(i for i in body["evidence"] if i["id"] == key)


@pytest.fixture
def stored(flood_model, client):
    store_rain(SUNAMGANJ, 60.0)
    store_rain(DHAKA, 0.0)
    assert predict(client).status_code in (200, 201)


def test_an_unknown_district_is_404(client):
    assert client.get(f"{URL}/BD0000", params={"target_date": "2022-06-18"}).status_code == 404


def test_no_stored_forecast_is_unavailable_never_low_risk(client):
    body = evidence(client)
    assert body["forecast"]["status"] == "unavailable" and body["forecast"]["level"] is None and body["forecast"]["probability"] is None
    assert "not a low-risk result" in body["forecast"]["message"]
    assert body["alert"]["status"] == "unavailable" and body["alert"]["alert_id"] is None
    assert item(body, "rain")["status"] == "missing"
    assert "rain" in body["missing"]


def test_stored_rain_is_shown_even_when_no_forecast_exists(flood_model, client):
    store_rain(SUNAMGANJ, 12.0)
    body = evidence(client)
    rain = item(body, "rain")
    assert body["forecast"]["status"] == "unavailable"
    assert rain["status"] == "available" and rain["technical"]["used_in_forecast"] is False
    assert rain["facts"]["rain_7d_mm"] == 84.0


def test_an_unsupported_district_has_no_forecast_and_says_so(stored, client):
    body = evidence(client, KHULNA)
    assert body["forecast"]["status"] == "unsupported" and body["forecast"]["level"] is None
    assert "not a low-risk result" in body["forecast"]["message"]
    assert body["district"]["forecast_supported"] is False


def test_forecast_and_alert_ids_match_the_alerts_page(stored, client):
    alerts = client.get("/api/v1/alerts", params={"target_date": TARGET.isoformat()}).json()
    assert alerts["count"] >= 1

    for alert in alerts["alerts"]:
        body = evidence(client, alert["district"]["pcode"])
        assert body["forecast"]["prediction_id"] == alert["alert_id"] == body["alert"]["alert_id"]
        assert body["forecast"]["model_version"] == alert["model_version"]
        assert body["forecast"]["issued_at"] == alerts["issued_at"] or body["forecast"]["issued_at"][:19] == alert["issued_at"][:19]
        assert body["forecast"]["data_through"] == alerts["data_through"]
        assert body["forecast"]["probability"] == alert["probability"]
        assert body["forecast"]["level"] == body["alert"]["level"] == alert["level"]
        assert body["alert"]["lifecycle"]["status"] == alert["lifecycle"]["status"]
        assert body["alert"]["lifecycle"]["reasons"] == alert["lifecycle"]["reasons"]
        assert body["alert"]["lifecycle"]["publishable"] == alert["lifecycle"]["publishable"]
        assert body["alert"]["day"]["in_tested_season"] == alerts["day"]["in_tested_season"]


def test_an_in_season_alert_is_active_with_the_same_policy_result(stored, client):
    now = datetime(TARGET.year, TARGET.month, TARGET.day, 3, tzinfo=timezone.utc)
    body = client.portal.call(district_evidence, SUNAMGANJ, TARGET, now)
    assert body["alert"]["status"] == "active" and body["alert"]["lifecycle"]["publishable"] is True
    stored_prediction = client.get("/api/v1/predictions", params={"target_date": TARGET.isoformat()}).json()
    p = next(x for x in stored_prediction["predictions"] if x["pcode"] == SUNAMGANJ)
    assert body["alert"]["lifecycle"]["reasons"] == policy.evaluate(p, now)["reasons"] == []


def test_a_district_below_the_watch_line_has_no_alert_but_a_forecast(stored, client):
    body = evidence(client, DHAKA)
    assert body["forecast"]["status"] == "available" and body["forecast"]["level"] == "none"
    assert body["alert"]["status"] == "none" and body["alert"]["lifecycle"] is None


def test_the_creation_event_is_part_of_the_districts_history(stored, client):
    body = evidence(client)
    assert [e["change"] for e in body["alert"]["history"]] == ["created"]
    assert all(e["pcode"] == SUNAMGANJ for e in body["alert"]["history"])
    assert evidence(client, DHAKA)["alert"]["history"] == []


def test_every_item_names_its_source_relevance_and_limits(stored, client):
    for i in evidence(client)["evidence"]:
        assert i["source"] and i["relevance"] and i["limitations"] and i["status"] in {"available", "stale", "missing", "static", "unknown"}


def test_hazard_is_static_and_never_a_current_observation(stored, client):
    hazard = item(evidence(client), "hazard")
    assert hazard["kind"] == "historical_hazard" and hazard["status"] == "static" and hazard["observed_at"] is None
    assert any("does not say that flooding is happening now" in l for l in hazard["limitations"])


def test_modelled_river_is_never_called_a_gauge_and_regional_is_not_local(stored, client):
    river = item(evidence(client, DHAKA), "river")
    assert river["kind"] == "modelled" and river["technical"]["data_class"] == "modelled_river_discharge"
    assert any("not a gauge" in l for l in river["limitations"])
    if river["facts"]["river_link_class"] != "verified_local":
        assert "regional river" in river["relevance"]
        assert any("not a verified local reading" in l for l in river["limitations"])


def test_a_missing_river_is_missing_not_zero(stored, client):
    river = item(evidence(client), "river")
    assert river["status"] == "missing" and river["facts"]["discharge_m3s"] is None


def test_the_satellite_item_shows_a_pass_age_or_says_none(stored, client):
    sat = item(evidence(client), "satellite")
    assert sat["kind"] == "observed" and sat["status"] in {"available", "stale", "missing"}
    if sat["status"] != "missing":
        assert sat["freshness"]["age_days_at_target"] >= 0 and sat["observed_at"] <= TARGET.isoformat()


def test_rain_forecast_is_a_forecast_and_not_a_forecast_input(stored, client):
    now = datetime.now(timezone.utc).replace(tzinfo=None, minute=0, second=0, microsecond=0)
    with MongoClient(URI) as mongo:
        mongo[DB]["rain_forecast_hourly"].insert_many([
            {"_id": f"x{h}", "site_id": f"district-{SUNAMGANJ}", "fetched_at": now - timedelta(hours=1), "valid_time": now + timedelta(hours=h),
             "precipitation_mm": 1.0, "missing": False} for h in range(80)])

    forecast = item(evidence(client, target=datetime.now(timezone.utc).date()), "rain_forecast")
    assert forecast["kind"] == "forecast" and forecast["status"] == "available"
    assert forecast["technical"]["used_in_forecast"] is False and forecast["facts"]["hours_covered"] > 0
    assert any("never an observation" in l for l in forecast["limitations"])


def test_data_trust_reports_per_source_status_and_readiness(stored, client):
    trust = evidence(client)["data_trust"]
    ids = {s["source_id"] for s in trust["sources"]}
    assert {"era5_rain", "gfs_recent_rain", "glofas_river", "sentinel1_flood_passes", "jrc_flood_hazard"} <= ids
    assert "can_forecast" in trust["readiness"]


def test_input_quality_is_stored_with_each_prediction(stored, client):
    body = evidence(client)
    q = body["forecast"]["input_quality"]
    assert q["rain"]["last_day"] == (TARGET - timedelta(days=1)).isoformat()
    assert "river_flow_missing" in q["notes"]


def test_the_district_list_marks_the_unsupported_ones(client):
    body = client.get(URL).json()
    assert body["count"] == 64
    by = {d["pcode"]: d for d in body["districts"]}
    assert by[SUNAMGANJ]["forecast_supported"] is True and by[KHULNA]["forecast_supported"] is False
    assert sum(not d["forecast_supported"] for d in body["districts"]) == 8
    assert set(by[SUNAMGANJ]) == {"pcode", "name", "division", "forecast_supported"}


def test_a_stored_rain_forecast_does_not_describe_a_day_it_does_not_cover(stored, client):
    now = datetime.now(timezone.utc).replace(tzinfo=None, minute=0, second=0, microsecond=0)
    with MongoClient(URI) as mongo:
        mongo[DB]["rain_forecast_hourly"].insert_many([
            {"_id": f"y{h}", "site_id": f"district-{SUNAMGANJ}", "fetched_at": now, "valid_time": now + timedelta(hours=h + 1),
             "precipitation_mm": 1.0, "missing": False} for h in range(72)])
    # TARGET is in 2022: the forecast fetched today says nothing about it.
    old = item(evidence(client), "rain_forecast")
    assert old["status"] == "missing" and old["facts"].get("total_mm") is None
    assert any("does not cover" in l for l in old["limitations"])
    today = item(evidence(client, target=now.date()), "rain_forecast")
    assert today["status"] == "available" and today["facts"]["total_mm"] > 0
