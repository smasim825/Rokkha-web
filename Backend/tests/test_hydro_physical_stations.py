"""
Physical stations, observations and their separation from modelled GloFAS cells.

The HTML below is a hand-made TEST FIXTURE in the shape of the public FFWC table. It is not real data.
Checks on a real saved page run only when data/hydro/raw/ffwc/ holds one (skipped otherwise).
"""

import json
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest
from pymongo import MongoClient

from app.core.config import settings
from app.modules.hydro import stations as S
from scripts import import_physical_stations as importer
from scripts import fetch_ffwc_public_tables as fetcher

BACKEND = Path(__file__).resolve().parent.parent

FIXTURE = """<table><thead><tr><td colspan='3'> </td><td colspan='2'>WL - Observe <i>(mMSL)</i></td></tr>
<tr><td rowspan='4'>River Name</td><td rowspan='4'>Station</td><td rowspan='4'>Danger Level</td><td>30-12</td><td>31-12</td></tr></thead>
<tr><td colspan='-33'>Test Basin</td></tr>
<tr><td>Testriver</td><td>Alpha</td><td>10.50</td><td>7.25</td><td>7.40</td></tr>
<tr><td>Testriver</td><td>Beta</td><td>5.00</td><td>0.00</td><td>-0.20</td></tr>
<tr><td>Other</td><td>Gamma</td><td>3.00</td><td>-</td><td>2.10</td></tr></table>
<p>TABLE OF OBSERVED WATER LEVELS : 01-01-2026</p>"""
FIXTURE = FIXTURE.replace("<table>", "<h3>TABLE OF OBSERVED WATER LEVELS : 01-01-2026</h3><table>", 1)
NOW = datetime(2026, 1, 1, 12, 0, tzinfo=timezone.utc)


def build():
    return fetcher.build(FIXTURE, "http://example.test/obs", NOW)


def test_parser_reads_stations_and_rejects_other_pages():
    parsed = S.parse_ffwc_water_level_table(FIXTURE, "observed")
    assert parsed["columns"] == ["30-12", "31-12"] and [s["station"] for s in parsed["stations"]] == ["Alpha", "Beta", "Gamma"]
    with pytest.raises(S.SourceFormatError):
        S.parse_ffwc_water_level_table("<html>not the table</html>", "observed")
    with pytest.raises(S.SourceFormatError):
        S.parse_ffwc_water_level_table(FIXTURE, "forecast")


def test_year_rollover_and_timezone():
    t = S.column_timestamp("2026-01-01", "31-12")
    assert t.year == 2025 and t.tzinfo is not None and t.hour == 0          # 06:00 at UTC+6 = 00:00 UTC


def test_station_records_keep_identity_and_never_invent_ids_or_coordinates():
    stations, observations, summary = build()
    alpha = next(s for s in stations if s["name"] == "Alpha")
    assert alpha["record_class"] == S.PHYSICAL_GAUGE and alpha["institution"].startswith("FFWC")
    assert alpha["river"] == "Testriver" and alpha["danger_level"] == {"value": 10.5, "unit": "mMSL", "source": "FFWC public table"}
    assert alpha["official_station_id"] is None and alpha["location"] is None
    assert alpha["reach_association"]["evidence_status"] == "MISSING"
    assert alpha["source"]["url"] == "http://example.test/obs" and alpha["source"]["table_date"] == "2026-01-01"
    assert summary["stations"] == 3 and summary["observations"] == 6


def test_observation_quality_rules():
    _, observations, _ = build()
    by = {o["_id"].split("|")[0] + o["observed_at"].strftime("%d"): o for o in observations}
    assert by["ffwc-name:alpha30"]["value"] == 7.25 and by["ffwc-name:alpha30"]["unit"] == "mMSL"
    assert by["ffwc-name:beta30"]["value"] is None and "SUSPECT_ZERO" in by["ffwc-name:beta30"]["quality_flags"]
    assert by["ffwc-name:beta31"]["value"] == -0.2 and "NEGATIVE_LEVEL_CHECK" in by["ffwc-name:beta31"]["quality_flags"]
    assert by["ffwc-name:gamma30"]["value"] is None and "MISSING" in by["ffwc-name:gamma30"]["quality_flags"]
    assert all(o["observed_at"].tzinfo is not None and o["kind"] == "observed" for o in observations)
    assert all(o["value_raw"] != "" for o in observations)              # the source text is always kept


def test_unit_variable_kind_and_timezone_validation():
    when = datetime(2026, 1, 1, tzinfo=timezone.utc)
    args = ("k", "water_level", "1.0", "mMSL", when, "observed", "s", "u", NOW)
    assert S.normalise_observation(*args)["value"] == 1.0
    with pytest.raises(ValueError):
        S.normalise_observation("k", "water_level", "1.0", "m3/s", when, "observed", "s", "u", NOW)     # wrong unit
    with pytest.raises(ValueError):
        S.normalise_observation("k", "flood_depth", "1.0", "m", when, "observed", "s", "u", NOW)       # unknown variable
    with pytest.raises(ValueError):
        S.normalise_observation("k", "water_level", "1.0", "mMSL", when.replace(tzinfo=None), "observed", "s", "u", NOW)
    with pytest.raises(ValueError):
        S.normalise_observation("k", "water_level", "1.0", "mMSL", when, "guess", "s", "u", NOW)
    assert S.normalise_observation("k", "discharge", "-3", "m3/s", when, "observed", "s", "u", NOW)["quality_flags"] == ["NEGATIVE_DISCHARGE"]
    assert "UNPARSEABLE" in S.normalise_observation("k", "water_level", "abc", "mMSL", when, "observed", "s", "u", NOW)["quality_flags"]


def test_observed_forecast_and_modelled_never_share_an_id():
    when = datetime(2026, 1, 1, tzinfo=timezone.utc)
    ids = {S.normalise_observation("k", "water_level", "1", "mMSL", when, kind, "s", "u", NOW)["_id"] for kind in S.KINDS}
    assert len(ids) == 3


def test_series_checks_and_freshness():
    _, observations, _ = build()
    series = [o for o in observations if o["station_key"] == "ffwc-name:alpha"]
    assert S.check_series(series) == {"duplicate_ids": [], "out_of_order": False, "missing": 0, "flagged": 0}
    assert S.check_series(series + series[:1])["duplicate_ids"] == [series[0]["_id"]]
    assert S.check_series(list(reversed(series)))["out_of_order"] is True
    assert S.freshness(NOW - timedelta(hours=5), NOW) == "fresh" and S.freshness(NOW - timedelta(days=3), NOW) == "stale"


def test_association_rules_never_verify_by_distance_alone():
    no_location = {"location": None}
    assert S.associate_station_to_reach(no_location, [{"hyriv_id": 1, "distance_km": 0.1}])["evidence_status"] == "MISSING"
    located = {"location": {"type": "Point", "coordinates": [90, 24]}}
    assert S.associate_station_to_reach(located, [])["evidence_status"] == "UNVERIFIED"
    near = [{"hyriv_id": 7, "distance_km": 0.2}, {"hyriv_id": 8, "distance_km": 3.0}]
    result = S.associate_station_to_reach(located, near)
    assert result["evidence_status"] == "CANDIDATE" and result["hyriv_id"] == 7
    assert S.associate_station_to_reach(located, near, {"reviewer": "x"})["evidence_status"] == "CANDIDATE"   # incomplete review
    full = {"reviewer": "x", "date": "2027-01-02", "checked": "river name and chainage against the BWDB station sheet"}
    assert S.associate_station_to_reach(located, near, full)["evidence_status"] == "VERIFIED"


def test_physical_gauges_are_separate_from_glofas_cells():
    sites = json.loads((BACKEND / "data" / "ingestion" / "sites.json").read_text())["sites"]
    cell_ids = {s["site_id"] for s in sites if s["kind"] == "river"}
    stations, _, _ = build()
    assert not cell_ids & {s["_id"] for s in stations}
    assert {s["record_class"] for s in stations} == {"physical_gauge"} and S.MODELLED_CELL != S.PHYSICAL_GAUGE
    glofas = [s for s in json.loads((BACKEND / "data" / "ingestion" / "sites.json").read_text())["sites"] if s["kind"] == "river"]
    assert all(g["measures"] == ["river_discharge"] for g in glofas)


# ---- database and API (disposable pytest database) -------------------------

def count(name):
    with MongoClient(settings.MONGODB_URI) as m:
        return m[settings.MONGODB_DATABASE][name].count_documents({})


@pytest.fixture
def saved(tmp_path):
    stations, observations, _ = build()
    (tmp_path / "physical_stations_ffwc.json").write_text(json.dumps(stations))
    (tmp_path / "observations_ffwc.json").write_text(json.dumps(observations, default=str))
    return tmp_path


def test_api_is_empty_and_honest_before_any_import(client):
    body = client.get("/api/v1/hydro/physical-stations").json()
    assert body["count"] == 0 and body["verified_reach_associations"] == 0
    assert client.get("/api/v1/hydro/physical-stations/source-status").json()["freshness"] == "missing"
    assert client.get("/api/v1/hydro/physical-stations/nope").status_code == 404


def test_import_is_idempotent_and_api_is_read_only(client, saved):
    importer.run_import(settings.MONGODB_URI, settings.MONGODB_DATABASE, saved)
    importer.run_import(settings.MONGODB_URI, settings.MONGODB_DATABASE, saved)
    assert count("hydro_physical_stations") == 3 and count("hydro_observations") == 6
    listing = client.get("/api/v1/hydro/physical-stations").json()
    assert listing["count"] == 3 and listing["record_class"] == "physical_gauge"
    obs = client.get("/api/v1/hydro/physical-stations/ffwc-name:beta/observations").json()
    assert [o["value"] for o in obs["observations"]] == [-0.2, None] and obs["observations"][0]["freshness"] == "stale"
    assert client.get("/api/v1/hydro/physical-stations/ffwc-name:beta/observations?variable=flood").status_code == 422
    assert client.get("/api/v1/hydro/physical-stations?river=Testriver").json()["count"] == 2
    assert client.post("/api/v1/hydro/physical-stations", json={}).status_code == 405
    assert "geometry" not in json.dumps(listing)


def test_import_refuses_protected_database_atlas_and_bad_records(tmp_path, saved):
    with pytest.raises(importer.ImportRefused):
        importer.run_import(settings.MONGODB_URI, "hydro_check", saved)
    with pytest.raises(importer.ImportRefused):
        importer.run_import("mongodb+srv://x.mongodb.net", "any", saved)
    stations = json.loads((saved / "physical_stations_ffwc.json").read_text())
    stations[0]["record_class"] = "modelled_discharge_cell"
    (saved / "physical_stations_ffwc.json").write_text(json.dumps(stations))
    with pytest.raises(importer.ImportRefused):
        importer.run_import(settings.MONGODB_URI, settings.MONGODB_DATABASE, saved)
    assert count("hydro_physical_stations") == 0


def test_modelled_cells_endpoint_is_labelled_and_geometry_stays_closed(client, tmp_path):
    from tests.test_api_hydro import write_processed
    from scripts import import_hydro_foundation as hydro_importer
    write_processed(tmp_path / "net")
    hydro_importer.run_import(settings.MONGODB_URI, settings.MONGODB_DATABASE, tmp_path / "net")
    cells = client.get("/api/v1/hydro/modelled-cells").json()
    assert cells["record_class"] == "modelled_discharge_cell" and "never gauges" in cells["note"]
    assert client.get("/api/v1/hydro/reaches/2?geometry=true").status_code == 403


def test_real_saved_ffwc_page_if_present():
    pages = sorted((BACKEND / "data" / "hydro" / "raw" / "ffwc").glob("*/observed.html"))
    if not pages:
        pytest.skip("no saved FFWC page (run scripts/fetch_ffwc_public_tables.py)")
    stations, observations, summary = fetcher.build(pages[-1].read_text(errors="ignore"), "saved", NOW)
    assert summary["stations"] > 100 and all(s["official_station_id"] is None and s["location"] is None for s in stations)
    assert summary["suspect_zero"] > 0 and len({o["_id"] for o in observations}) == len(observations)
