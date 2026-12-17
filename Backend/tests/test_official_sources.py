"""Official FFWC water levels / forecasts and DDM shelter records: parsing, staleness, failure and privacy."""
import asyncio
import json
from datetime import datetime, timezone
from pathlib import Path

import httpx
import pytest

from app.core.config import settings
from app.modules.geospatial import official_shelters as D
from app.modules.hydro import ffwc_live as F

FORECAST = (Path(__file__).parent / "fixtures" / "ffwc_forecast_2024-08-23.html").read_text(errors="replace")


def observed(v1="17.18", v2="17.05"):
    cell = "</td><td>".join
    return ("TABLE OF OBSERVED WATER LEVELS : 23-08-2024 <table>"
            "<tr><td colspan='2'>WL - Observe</td></tr>"
            f"<tr><td>{cell(['River Name', 'Station', 'Danger', '22-08', '23-08'])}</td></tr>"
            "<tr><td>Brahmaputra Basin</td></tr>"
            f"<tr><td>{cell(['Jamuna', 'Bahadurabad', '19.05', v1, v2])}</td></tr>"
            f"<tr><td>{cell(['Jamuna', 'Aricha', '8.95', '0.00', '-'])}</td></tr></table>")


def source(obs=None, fc=FORECAST, status=200):
    def handler(request):
        return httpx.Response(status, text=(obs or observed()) if "waterlevelobs" in str(request.url) else fc)
    return httpx.MockTransport(handler)


@pytest.fixture(autouse=True)
def clean(monkeypatch):
    monkeypatch.setattr(F, "_cache", {"data": None, "good_at": 0.0, "tried_at": None, "error": False})
    monkeypatch.setattr(D, "_cache", {"data": None, "tried_at": None, "error": False})
    monkeypatch.setattr(settings, "FFWC_PUBLIC_TABLES", True)
    monkeypatch.setattr(settings, "DDM_SHELTERS_ENABLED", True)


def levels(day=23):
    return asyncio.run(F.levels(datetime(2024, 8, day, 6, tzinfo=timezone.utc)))


def station(result, name):
    return next(s for s in result["stations"] if s["station"] == name)


def test_reading_danger_margin_and_five_day_forecast(monkeypatch):
    monkeypatch.setattr(F, "_transport", source())
    out = levels()
    s = station(out, "Bahadurabad")
    assert out["status"] == "current" and out["forecast_status"] == "published"
    assert s["latest"] == {"date": "2024-08-23", "level_m": 17.05}
    assert s["below_danger_m"] == 2.0 and s["reading_status"] == "current"
    assert [p["lead_days"] for p in s["forecast"]] == [1, 2, 3, 4, 5]
    assert s["forecast"][0]["date"] == "2024-08-24"


def test_zero_and_dash_are_missing_not_levels(monkeypatch):
    monkeypatch.setattr(F, "_transport", source())
    s = station(levels(), "Aricha")
    assert s["latest"] is None and s["reading_status"] == "missing" and s["below_danger_m"] is None


def test_old_table_is_stale_and_past_forecasts_are_withdrawn(monkeypatch):
    monkeypatch.setattr(F, "_transport", source())
    out = asyncio.run(F.levels(datetime(2024, 9, 20, tzinfo=timezone.utc)))
    assert out["status"] == "stale" and out["forecast_status"] == "expired"
    assert all(s["forecast"] == [] for s in out["stations"])


def test_dry_season_table_without_forecast_columns():
    html = ("TABLE OF FORECAST WATER LEVELS : 13-12-2026 <td colspan='2'>WL - Observe</td><table>"
            "<tr><td>River Name</td><td>Station</td><td>Danger</td><td>12-12</td><td>13-12</td><td></td></tr>"
            "<tr><td>Brahmaputra Basin</td></tr><tr><td>Jamuna</td><td>Aricha</td><td>8.95</td><td>-</td><td>-</td><td>1</td></tr></table>")
    assert F.parse_forecast(html)["stations"] == {}


def test_forecast_failure_keeps_the_readings(monkeypatch):
    monkeypatch.setattr(F, "_transport", source(fc="<html>maintenance</html>"))
    out = levels()
    assert out["forecast_status"] == "unavailable" and out["counts"]["with_reading"] == 1


def test_source_down_with_nothing_cached_is_unavailable(monkeypatch):
    monkeypatch.setattr(F, "_transport", source(status=503))
    out = levels()
    assert out["status"] == "unavailable" and out["stations"] == []


def test_failed_refresh_serves_last_good_copy_and_says_so(monkeypatch):
    monkeypatch.setattr(F, "_transport", source())
    levels()
    F._cache["tried_at"] -= F.TTL_SECONDS + 1
    monkeypatch.setattr(F, "_transport", source(status=503))
    out = levels()
    assert out["served_from_cache"] is True and out["counts"]["with_reading"] == 1


def test_switched_off(monkeypatch):
    monkeypatch.setattr(settings, "FFWC_PUBLIC_TABLES", False)
    assert levels()["status"] == "disabled"


def row(i, name="উত্তর বিদ্যালয়", lat="23.1", lon="90.2", kind="Flood"):
    return {"id": str(i), "name": name, "lat": lat, "lon": lon, "shelter_type_id": kind, "capacity": "80", "covering_people": "400",
            "status": "Useable", "contact_person": "Person, 01700000000", "district_name": "Dhaka", "safe_water": "0", "disabled_friendly": "0"}


def ddm(rows, status=200):
    html = "<script>let shelter = " + json.dumps(rows) + "; other();</script>"
    return httpx.MockTransport(lambda request: httpx.Response(status, text=html))


def test_shelters_are_validated_deduplicated_and_keep_bangla(monkeypatch):
    rows = [row(1), row(1), row(2), row(3, name="B", kind="Cyclone"), row(4, lat="0", lon="0"), row(5, kind="Other"),
            row(6, name="Killa", lat="22.5", kind="Mujib Killa")]
    monkeypatch.setattr(D, "_transport", ddm(rows))
    out = asyncio.run(D.search(23.1, 90.2, 10))
    assert out["total"] == 3 and out["by_category"] == {"cyclone_shelter": 1, "flood_shelter": 1, "disaster_killa": 1}
    first = out["shelters"][0]
    assert first["name"] == "উত্তর বিদ্যালয়" and first["distance_km"] == 0.0 and first["shared_location"] is True


def test_unfilled_facility_flags_are_not_exposed(monkeypatch):
    monkeypatch.setattr(D, "_transport", ddm([row(1)]))
    out = asyncio.run(D.search(23.1, 90.2, 5))
    assert not {"safe_water", "disabled_friendly"} & set(out["shelters"][0])


def test_national_list_carries_no_contacts(monkeypatch):
    monkeypatch.setattr(D, "_transport", ddm([row(1)]))
    out = asyncio.run(D.search(None, None, 5))
    assert "01700000000" not in json.dumps(out)


def test_shelter_source_down_or_changed_is_unavailable(monkeypatch):
    monkeypatch.setattr(D, "_transport", httpx.MockTransport(lambda r: httpx.Response(200, text="<html>redesigned</html>")))
    assert asyncio.run(D.search(None, None, 5))["status"] == "unavailable"


def test_shelter_endpoint_validates_coordinates(client, monkeypatch):
    monkeypatch.setattr(D, "_transport", ddm([row(1)]))
    assert client.get("/api/v1/geospatial/shelters/official", params={"lat": 123, "lng": 90}).status_code == 422
    assert client.get("/api/v1/geospatial/shelters/official", params={"lat": 23.1, "lng": 90.2}).json()["status"] == "ok"


def test_levels_endpoint(client, monkeypatch):
    monkeypatch.setattr(F, "_transport", source())
    assert client.get("/api/v1/hydro/ffwc/levels").json()["counts"]["stations"] == 2


@pytest.mark.parametrize("year,expected", [("নির্মানাধীন", True), ("নির্মাণাধীন", True), ("Under construction", True), ("2004", False), ("", False)])
def test_a_shelter_recorded_as_under_construction_is_flagged(monkeypatch, year, expected):
    monkeypatch.setattr(D, "_transport", ddm([{**row(1), "construction_year": year}]))
    assert asyncio.run(D.search(23.1, 90.2, 5))["shelters"][0]["under_construction"] is expected
