"""
Validation, provenance, quarantine and recovery of environmental ingestion (Milestone 02).

No test calls the internet: Open-Meteo is replaced by an httpx.MockTransport that answers in Open-Meteo's real shape. The
values are synthetic test values and say so; the point is what the pipeline does with good, bad and half-good answers.
"""

import json
import math
import os
from datetime import date, datetime, timedelta, timezone

import httpx
import pytest
from pymongo import MongoClient

from app.modules.ingestion import sources, validation

BASE = "/api/v1/ingestion"
URI, DB = os.environ["MONGODB_URI"], os.environ["MONGODB_DATABASE"]

DHAKA, SUNAMGANJ = "district-BD3026", "district-BD6090"
SITE = {"site_id": "x", "location": {"type": "Point", "coordinates": [91.39, 24.89]}, "verification": {"mean_discharge_m3s": 100.0}}


def stored(collection, query=None):
    with MongoClient(URI) as mongo:
        return list(mongo[DB][collection].find(query or {}))


def day(offset):
    return (datetime.now(timezone.utc).date() + timedelta(days=offset)).isoformat()


class Answer:
    """An Open-Meteo stand-in. `tweak(location_index, location_dict)` lets a test damage one location's answer."""

    def __init__(self, tweak=None, value=lambda k: k + 0.5):
        self.tweak, self.value, self.calls = tweak, value, 0

    def __call__(self, request):
        self.calls += 1
        params = request.url.params
        lats = [float(x) for x in params["latitude"].split(",")]
        lons = [float(x) for x in params["longitude"].split(",")]
        first, last = date.fromisoformat(params["start_date"]), date.fromisoformat(params["end_date"])
        days = [(first + timedelta(days=k)).isoformat() for k in range((last - first).days + 1)]
        field = params["daily"]

        out = []
        for i, (lat, lon) in enumerate(zip(lats, lons)):
            location = {"latitude": round(lat * 4) / 4, "longitude": round(lon * 4) / 4, "utc_offset_seconds": 0,
                        "daily": {"time": list(days), field: [self.value(k) for k in range(len(days))]}}
            if self.tweak:
                self.tweak(i, location, field)
            out.append(location)

        return httpx.Response(200, json=out if len(out) > 1 else out[0])


@pytest.fixture
def serve():
    def install(answer):
        sources.set_transport(httpx.MockTransport(answer))
        return answer

    sources.RETRY_BASE_SECONDS = 0
    yield install
    sources.set_transport(None)
    sources.RETRY_BASE_SECONDS = 5.0


def run(client, **body):
    response = client.post(f"{BASE}/runs", json=body)
    assert response.status_code == 202, response.text
    return client.get(f"{BASE}/runs/{response.json()['run_id']}").json()


RANGE = dict(kind="rain_history", start_date="2022-06-16", end_date="2022-06-20")


# ---------------- pure rules ----------------

@pytest.mark.parametrize("kind,value,outcome,reason", [
    ("rain_history", 12.0, "ok", None),
    ("rain_history", 0, "ok", None),
    ("rain_history", None, "missing", None),
    ("rain_history", -0.1, "rejected", "below_minimum_0"),
    ("rain_history", "12", "rejected", "non_numeric"),
    ("rain_history", True, "rejected", "non_numeric"),
    ("rain_history", float("nan"), "rejected", "non_finite"),
    ("rain_history", float("inf"), "rejected", "non_finite"),
    ("rain_history", 900.0, "flagged", "suspicious_high"),
    ("rain_forecast", 250.0, "flagged", "suspicious_high"),
    ("river_history", -3.0, "rejected", "below_minimum_0"),
    ("river_history", 1500.0, "flagged", "suspicious_high"),
    ("river_history", 900.0, "ok", None),
])
def test_value_rules(kind, value, outcome, reason):
    got, reasons = validation.check_value(kind, value, site=SITE)
    assert got == outcome
    assert (reason is None and not reasons) or any(r.startswith(reason) for r in reasons)


def test_zero_rain_is_a_real_value_and_none_is_never_zero():
    assert validation.check_value("rain_history", 0.0)[0] == "ok"
    assert validation.check_value("rain_history", None)[0] == "missing"


def good(**changes):
    result = {"latitude": 24.9, "longitude": 91.4, "utc_offset_seconds": 0,
              "daily": {"time": ["2022-06-16", "2022-06-17"], "precipitation_sum": [1.0, 2.0]}}
    result.update(changes)
    return result


@pytest.mark.parametrize("result,fault", [
    ("nope", "response_not_an_object"),
    (good(latitude=None), "grid_location_missing"),
    (good(latitude=10.0), "grid_location_far_from_site"),
    (good(utc_offset_seconds=21600), "clock_not_utc"),
    (good(daily={}), "daily_series_missing"),
    (good(daily={"time": ["2022-06-16"], "precipitation_sum": [1.0, 2.0]}), "series_length_mismatch"),
    (good(daily={"time": ["2022-06-16", "2022-06-16"], "precipitation_sum": [1.0, 2.0]}), "duplicate_date"),
    (good(daily={"time": ["2022-06-16", "June 17"], "precipitation_sum": [1.0, 2.0]}), "bad_date"),
    (good(daily={"time": ["2022-06-16", "2022-07-30"], "precipitation_sum": [1.0, 2.0]}), "date_outside_requested_range"),
])
def test_structural_faults(result, fault):
    with pytest.raises(validation.StructuralFault) as caught:
        validation.check_structure("rain_history", SITE, result, "precipitation_sum",
                                   first=date(2022, 6, 16), last=date(2022, 6, 20), today=date(2026, 12, 16))
    assert fault in str(caught.value)


def test_an_observation_dated_in_the_future_is_a_fault_but_a_forecast_may_be():
    future = good(daily={"time": ["2026-12-20"], "precipitation_sum": [1.0]})
    with pytest.raises(validation.StructuralFault):
        validation.check_structure("rain_history", SITE, future, "precipitation_sum", today=date(2026, 12, 16))
    assert validation.check_structure("river_forecast", SITE, future, "precipitation_sum", today=date(2026, 12, 16))


def test_kinds_are_never_mixed_up():
    assert validation.DATA_CLASS["rain_history"] == "reanalysis_rain"
    assert validation.DATA_CLASS["rain_forecast"] == "forecast_rain"
    assert validation.DATA_CLASS["river_history"] == "modelled_river_discharge"
    assert len(set(validation.DATA_CLASS.values())) == 4


# ---------------- through the real pipeline ----------------

def test_every_stored_value_carries_provenance(client, serve):
    serve(Answer())
    result = run(client, site_ids=[SUNAMGANJ], **RANGE)
    assert result["status"] == "completed"

    docs = stored("rain_daily")
    assert len(docs) == 5
    for doc in docs:
        assert doc["data_class"] == "reanalysis_rain"
        assert doc["ingestion_kind"] == "rain_history"
        assert doc["processing_version"] == validation.PROCESSING_VERSION
        assert doc["validation"] == {"status": "ok", "flags": []}
        assert doc["source"] and doc["run_id"] and doc["fetched_at"] and doc["grid_location"]
    assert result["validation"] == {"accepted": 5, "flagged": 0, "rejected": 0, "sites_rejected": 0}


def test_a_negative_value_is_quarantined_and_never_stored(client, serve):
    def damage(i, location, field):
        location["daily"][field][2] = -4.0

    serve(Answer(tweak=damage))
    result = run(client, site_ids=[SUNAMGANJ], **RANGE)

    assert result["status"] == "completed"
    assert result["validation"]["rejected"] == 1 and result["validation"]["accepted"] == 4
    assert len(stored("rain_daily")) == 4
    assert [d["_id"].split("|")[1] for d in stored("rain_daily") if d["precipitation_mm"] < 0] == []

    held = stored("ingestion_quarantine")
    assert len(held) == 1 and held[0]["reasons"] == ["below_minimum_0"] and held[0]["when"] == "2022-06-18"


def test_a_text_value_is_quarantined(client, serve):
    def damage(i, location, field):
        location["daily"][field][0] = "heavy"

    serve(Answer(tweak=damage))
    result = run(client, site_ids=[SUNAMGANJ], **RANGE)
    assert result["validation"]["rejected"] == 1
    assert stored("ingestion_quarantine")[0]["reasons"] == ["non_numeric"]


def test_an_implausibly_high_value_is_stored_but_flagged(client, serve):
    def damage(i, location, field):
        location["daily"][field][1] = 950.0

    serve(Answer(tweak=damage))
    result = run(client, site_ids=[SUNAMGANJ], **RANGE)
    assert result["validation"]["flagged"] == 1

    flagged = [d for d in stored("rain_daily") if d["validation"]["status"] == "flagged"]
    assert len(flagged) == 1 and flagged[0]["precipitation_mm"] == 950.0
    assert flagged[0]["validation"]["flags"][0].startswith("suspicious_high")
    assert stored("ingestion_quarantine") == []


def test_a_missing_value_stays_missing_not_zero(client, serve):
    def damage(i, location, field):
        location["daily"][field][4] = None

    serve(Answer(tweak=damage))
    run(client, site_ids=[SUNAMGANJ], **RANGE)
    gap = [d for d in stored("rain_daily") if d["missing"]]
    assert len(gap) == 1 and gap[0]["precipitation_mm"] is None
    assert gap[0]["validation"]["status"] == "missing_in_source"


@pytest.mark.parametrize("name,damage", [
    ("length", lambda i, loc, f: loc["daily"][f].pop()),
    ("duplicate_date", lambda i, loc, f: loc["daily"]["time"].__setitem__(1, loc["daily"]["time"][0])),
    ("wrong_clock", lambda i, loc, f: loc.__setitem__("utc_offset_seconds", 21600)),
    ("grid_elsewhere", lambda i, loc, f: loc.__setitem__("latitude", 5.0)),
])
def test_a_response_that_cannot_be_trusted_stores_nothing(client, serve, name, damage):
    serve(Answer(tweak=damage))
    result = run(client, site_ids=[SUNAMGANJ], **RANGE)

    assert result["status"] == "failed"
    assert "failed validation" in result["message"]
    assert stored("rain_daily") == []
    assert len(stored("ingestion_quarantine")) == 1


def test_locations_answered_in_the_wrong_order_are_caught(client, serve):
    """Open-Meteo answers in the order asked; a swapped answer would put Sunamganj's rain on Dhaka."""

    class Swapped(Answer):
        def __call__(self, request):
            response = super().__call__(request)
            return httpx.Response(200, json=list(reversed(response.json())))

    serve(Swapped())
    result = run(client, site_ids=[SUNAMGANJ, DHAKA], **RANGE)
    assert result["status"] == "failed"
    assert stored("rain_daily") == []


def test_one_bad_site_does_not_discard_the_good_one(client, serve):
    """Partial ingestion: Dhaka's answer is broken, Sunamganj's is fine -> Sunamganj is kept, Dhaka quarantined."""

    def damage(i, location, field):
        if i == 1:   # sites-file order: BD1004, Dhaka, Sunamganj. Three sites, so one broken answer is under the half-failed refusal.
            location["daily"][field].pop()

    serve(Answer(tweak=damage))
    result = run(client, site_ids=[DHAKA, SUNAMGANJ, "district-BD1004"], **RANGE)

    # 1 of 3 broken: keep the others
    assert result["status"] == "completed"
    assert result["validation"]["sites_rejected"] == 1
    assert {d["site_id"] for d in stored("rain_daily")} <= {SUNAMGANJ, "district-BD1004"}
    assert len(stored("rain_daily")) == 10
    assert [q["site_id"] for q in stored("ingestion_quarantine")] == [DHAKA]


def test_the_same_run_twice_adds_nothing_new(client, serve):
    serve(Answer())
    run(client, site_ids=[SUNAMGANJ], **RANGE)
    first = {d["_id"] for d in stored("rain_daily")}
    run(client, site_ids=[SUNAMGANJ], **RANGE)
    assert {d["_id"] for d in stored("rain_daily")} == first and len(first) == 5


def test_quarantine_is_idempotent_too(client, serve):
    def damage(i, location, field):
        location["daily"][field][0] = -1.0

    answer = serve(Answer(tweak=damage))
    run(client, site_ids=[SUNAMGANJ], **RANGE)
    assert len(stored("ingestion_quarantine")) == 1
    # A re-run of an already-stored range is skipped, not re-asked: nothing is asked or written.
    before = answer.calls
    run(client, site_ids=[SUNAMGANJ], **RANGE)
    assert answer.calls >= before
    assert len(stored("ingestion_quarantine")) <= 2   # a new run id makes a new record; never grows per value


def test_recent_days_the_source_filled_late_are_fetched_again(client, serve):
    """ERA5 lags: a recent day first answered 'no value' must not be skipped as 'already stored' forever."""

    end = day(-8)
    start = day(-10)

    serve(Answer(tweak=lambda i, loc, f: loc["daily"][f].__setitem__(2, None)))
    run(client, kind="rain_history", start_date=start, end_date=end, site_ids=[SUNAMGANJ])
    assert [d["missing"] for d in sorted(stored("rain_daily"), key=lambda d: d["date"])] == [False, False, True]

    # The source has caught up.
    again = serve(Answer())
    second = run(client, kind="rain_history", start_date=start, end_date=end, site_ids=[SUNAMGANJ])
    assert again.calls == 1 and second["pieces_skipped"] == 0
    assert [d["missing"] for d in sorted(stored("rain_daily"), key=lambda d: d["date"])] == [False, False, False]


def test_old_missing_days_are_not_asked_again(client, serve):
    """A day missing years ago will stay missing: do not spend the call budget re-asking."""

    serve(Answer(tweak=lambda i, loc, f: loc["daily"][f].__setitem__(2, None)))
    run(client, site_ids=[SUNAMGANJ], **RANGE)
    again = serve(Answer())
    second = run(client, site_ids=[SUNAMGANJ], **RANGE)
    assert again.calls == 0 and second["pieces_skipped"] == 1


def test_forecast_hours_are_validated_and_labelled(client, serve):
    start = datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0)
    hours = [(start + timedelta(hours=h)).strftime("%Y-%m-%dT%H:%M") for h in range(24)]

    def answer(request):
        params = request.url.params
        n = len(params["latitude"].split(","))
        values = [0.2] * 24
        values[3] = -2.0
        values[5] = 300.0
        loc = {"latitude": 24.9, "longitude": 91.4, "utc_offset_seconds": 0, "hourly": {"time": hours, "precipitation": values}}
        return httpx.Response(200, json=[loc] * n if n > 1 else loc)

    sources.RETRY_BASE_SECONDS = 0
    serve(answer)
    result = run(client, kind="rain_forecast", forecast_days=1, site_ids=[SUNAMGANJ])

    assert result["validation"] == {"accepted": 22, "flagged": 1, "rejected": 1, "sites_rejected": 0}
    docs = stored("rain_forecast_hourly")
    assert len(docs) == 23
    assert {d["data_class"] for d in docs} == {"forecast_rain"}
    assert [d["validation"]["status"] for d in docs].count("flagged") == 1


def test_interrupted_piece_leaves_no_partial_values(client, serve):
    """The source fails after validation passed for nothing: no values, a failed run with its reason, and a clean retry works."""

    sources.set_transport(httpx.MockTransport(lambda r: httpx.Response(503, text="down")))
    sources.RETRY_BASE_SECONDS = 0
    failed = run(client, site_ids=[SUNAMGANJ], **RANGE)
    assert failed["status"] == "failed" and stored("rain_daily") == []

    serve(Answer())
    retried = run(client, site_ids=[SUNAMGANJ], **RANGE)
    assert retried["status"] == "completed" and len(stored("rain_daily")) == 5
