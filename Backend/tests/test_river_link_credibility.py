"""River links: the classification rules, the 64-district assessment, and the API that serves it.

The rules are tested on made-up facts (pure function). The assessment test checks the shipped file against the
source data it was built from, so a rebuild that drifts is caught. Misleading links must never read as verified."""
import json
from pathlib import Path

import pytest
from shapely.geometry import Point, shape

from app.modules.geospatial import river_links
from app.modules.geospatial.river_links import classify

ROOT = Path(__file__).resolve().parents[1]
BASE = dict(site_id="s", distance_km=20.0, cell_lon=90.4, cell_lat=23.8, inside_district=False, match_status="CANDIDATE",
            network_relation="no_network_connection_found", reach_in_district=False, subbasin_overlaps_district=False, hydro_available=True)


def verdict(**over):
    return classify({**BASE, **over})


def test_inside_the_district_and_on_a_district_reach_is_verified_local():
    assert verdict(inside_district=True, reach_in_district=True)["class"] == "verified_local"


def test_a_point_inside_a_district_is_not_enough():
    result = verdict(inside_district=True)                       # inside, but its reach does not cross the district
    assert result["class"] == "nearby_unverified" and any("inside the district" in r for r in result["reasons"])


def test_an_unverified_match_is_never_verified_even_if_inside_and_connected():
    result = verdict(inside_district=True, reach_in_district=True, match_status="UNVERIFIED",
                     network_relation="station_upstream_of_district_reach", subbasin_overlaps_district=True)
    assert result["class"] == "nearby_unverified"


@pytest.mark.parametrize("relation,direction", [("station_upstream_of_district_reach", "upstream"), ("station_downstream_of_district_reach", "downstream")])
def test_network_connection_plus_shared_subbasin_is_catchment_at_any_distance(relation, direction):
    result = verdict(distance_km=160.0, network_relation=relation, subbasin_overlaps_district=True)
    assert result["class"] == "verified_catchment" and result["direction"] == direction


def test_connection_without_a_shared_subbasin_is_not_catchment():
    assert verdict(distance_km=30.0, network_relation="station_upstream_of_district_reach")["class"] == "nearby_unverified"
    assert verdict(distance_km=190.6, network_relation="station_upstream_of_district_reach")["class"] == "not_local"


def test_distance_alone_never_verifies_anything():
    assert verdict(distance_km=5.0)["class"] == "nearby_unverified"
    assert verdict(distance_km=50.0)["class"] == "nearby_unverified" and verdict(distance_km=50.1)["class"] == "not_local"


@pytest.mark.parametrize("bad", [dict(site_id=None), dict(distance_km=None), dict(cell_lon=None), dict(cell_lon=190.0), dict(cell_lat=-5.0), dict(cell_lon="x"), dict(hydro_available=False)])
def test_missing_or_invalid_evidence_is_unavailable_not_guessed(bad):
    assert verdict(**bad)["class"] == "unavailable"


def test_every_verdict_explains_itself():
    for over in (dict(), dict(inside_district=True, reach_in_district=True), dict(distance_km=99.0), dict(site_id=None)):
        assert verdict(**over)["reasons"]


# ---- the shipped assessment of all 64 districts ----

def assessment():
    data = river_links.all_links()
    assert data is not None, "run scripts/geospatial/build_river_link_credibility.py"
    return data


def test_all_64_districts_are_assessed_with_a_valid_class():
    data = assessment()
    codes = [d["pcode"] for d in data["districts"]]
    assert len(codes) == 64 == len(set(codes))
    assert all(d["class"] in river_links.CLASSES and d["reasons"] for d in data["districts"])
    assert sum(data["counts"].values()) == 64


def test_the_known_misleading_links_are_not_verified():
    by = {d["name"]: d for d in assessment()["districts"]}
    assert by["Cox's Bazar"]["class"] == "not_local" and by["Cox's Bazar"]["distance_km"] > 150
    assert by["Khulna"]["class"] == "not_local"
    assert by["Sunamganj"]["class"] == "verified_local"
    # No district more than 50 km away may be called local.
    assert not [d for d in by.values() if d["distance_km"] > 50 and d["class"] == "verified_local"]


def test_the_assessment_matches_its_sources_and_is_in_wgs84_bounds():
    data = assessment()
    static = {r["pcode"]: r for r in json.loads((ROOT / "data/ml/district_static.json").read_text())["districts"]}
    polys = {f["properties"]["pcode"]: shape(f["geometry"]) for f in json.loads((ROOT / "data/boundaries/bangladesh_districts.geojson").read_text())["features"]}
    sites = {s["site_id"]: s for s in json.loads((ROOT / "data/ingestion/sites.json").read_text())["sites"] if s["kind"] == "river"}
    for d in data["districts"]:
        assert d["distance_km"] == static[d["pcode"]]["river_distance_km"] and d["site_id"] == static[d["pcode"]]["river_site_id"]
        lon, lat = sites[d["site_id"]]["location"]["coordinates"]
        assert 88 <= lon <= 93 and 20 <= lat <= 27
        assert d["inside_district"] == polys[d["pcode"]].contains(Point(lon, lat))        # recomputed, not trusted


def test_the_assessment_file_holds_no_river_geometry():
    text = (ROOT / "data/ml/river_link_credibility.json").read_text()
    assert '"coordinates"' not in text and "hyriv" not in text.lower()


# ---- API ----

def test_api_lists_all_links_with_classes_and_meaning(client):
    body = client.get("/api/v1/geospatial/river-links").json()
    assert len(body["districts"]) == 64 and body["classes"] == list(river_links.CLASSES)
    assert set(body["meaning"]) == set(river_links.CLASSES) and body["limits"]


def test_api_one_district_and_unknown_district(client):
    ok = client.get("/api/v1/geospatial/river-links/BD2075")
    assert ok.status_code == 200 and ok.json()["pcode"] == "BD2075" and ok.json()["meaning"] and ok.json()["note"]
    assert client.get("/api/v1/geospatial/river-links/BD0000").status_code == 404


def test_api_says_so_when_the_assessment_has_not_been_built(client, monkeypatch):
    monkeypatch.setattr(river_links, "DATA_FILE", ROOT / "data" / "ml" / "does_not_exist.json")
    river_links.reload()
    try:
        assert client.get("/api/v1/geospatial/river-links").status_code == 404
    finally:
        monkeypatch.undo()
        river_links.reload()
