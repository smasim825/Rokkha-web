"""
River-network foundation: import, API and safety rules.

The tiny network below is hand-made TEST data (clearly not HydroRIVERS). It
checks the import and the API. Checks on the real processed data are in
test_hydro_foundation.py.
"""

import json
from pathlib import Path

import pytest
from pymongo import MongoClient

from scripts import import_hydro_foundation as importer  # noqa: E402
from app.core.config import settings


def write_processed(folder: Path, bad: bool = False):
    folder.mkdir(parents=True, exist_ok=True)

    def reach(i, down, flow, ord_flow):
        return {"_id": i, "source_dataset": "test", "source": {"HYRIV_ID": i, "NEXT_DOWN": down, "ORD_FLOW": ord_flow,
                "DIS_AV_CMS": flow, "UPLAND_SKM": flow * 10}, "geometry": {"type": "LineString", "coordinates": [[0, 0], [1, 1]]},
                "evidence_status": "DATASET-DERIVED"}

    reaches = [reach(1, 2, 5, 6), reach(2, 3, 50, 5), reach(3, 0, 500, 3), reach(4, 3, 3, 6)]
    (folder / "reaches.ndjson").write_text("\n".join(json.dumps(r) for r in reaches) + "\n")
    (folder / "basins.ndjson").write_text(json.dumps({"_id": 10, "source": {"HYBAS_ID": 10, "NEXT_DOWN": 0}, "geometry": None}) + "\n")
    links = [{"_id": "BD1:3", "pcode": "BD1", "hyriv_id": 3, "ord_flow": 3, "upland_skm": 5000, "evidence_status": "DATASET-DERIVED"},
             {"_id": "BD1:1", "pcode": "BD1", "hyriv_id": 1, "ord_flow": 6, "upland_skm": 50, "evidence_status": "DATASET-DERIVED"}]
    (folder / "district_reach_links.ndjson").write_text("\n".join(json.dumps(l) for l in links) + "\n")
    (folder / "district_basin_links.ndjson").write_text(json.dumps({"_id": "BD1:10", "pcode": "BD1", "hybas_id": 10, "district_area_share": 1.0}) + "\n")
    (folder / "station_links.json").write_text(json.dumps([{"_id": "site-a", "site_id": "site-a", "evidence_status": "CANDIDATE"}]))
    (folder / "district_summary.json").write_text(json.dumps({"BD1": {"pcode": "BD1", "name": "Test district", "evidence_status": "UNVERIFIED"}}))
    manifest = {"processed_on": "2026-12-15", "citation": "test", "license": "test", "sources": [], "selection": {},
                "counts": {"reaches": 4, "basins": 1, "district_reach_links": 2, "district_basin_links": 1},
                "validation": {"reaches": {"duplicate_ids": [], "dangling_downstream_references": [[1, 99]] if bad else [],
                                           "cycles": [], "upstream_downstream_consistent": True},
                               "basins": {"duplicate_ids": [], "dangling_downstream_references": [], "cycles": [],
                                          "upstream_downstream_consistent": True}}}
    (folder / "manifest.json").write_text(json.dumps(manifest))


@pytest.fixture
def processed(tmp_path):
    write_processed(tmp_path / "ok")
    return tmp_path / "ok"


def run(path, **kwargs):
    return importer.run_import(settings.MONGODB_URI, settings.MONGODB_DATABASE, path, **kwargs)


def count(name):
    with MongoClient(settings.MONGODB_URI) as m:
        return m[settings.MONGODB_DATABASE][name].count_documents({})


def test_api_refuses_until_an_import_has_completed(client):
    assert client.get("/api/v1/hydro/status").json()["imported"] is False
    assert client.get("/api/v1/hydro/stations").status_code == 503
    assert client.get("/api/v1/hydro/reaches/1").status_code == 503


def test_import_then_queries(client, processed):
    run(processed)
    status = client.get("/api/v1/hydro/status").json()
    assert status["imported"] is True and "VERIFIED" in status["evidence_legend"]
    assert "Lehner" in status["attribution"]

    reach = client.get("/api/v1/hydro/reaches/2").json()
    assert reach["source"]["NEXT_DOWN"] == 3 and "geometry" not in reach
    assert client.get("/api/v1/hydro/reaches/2?geometry=true").status_code == 403      # licence not settled
    assert "HydroSHEDS version 1" in status["licence_notice"] and status["geometry_public"] is False

    down = client.get("/api/v1/hydro/reaches/1/downstream").json()
    assert down["reach_ids"] == [2, 3] and down["evidence_status"] == "DATASET-DERIVED"
    up = client.get("/api/v1/hydro/reaches/3/upstream").json()
    assert sorted(up["reach_ids"]) == [1, 2, 4]
    assert client.get("/api/v1/hydro/reaches/3/upstream?limit=1").json()["truncated"] is True
    assert client.get("/api/v1/hydro/reaches/3/sideways").status_code == 404
    assert client.get("/api/v1/hydro/reaches/999").status_code == 404

    district = client.get("/api/v1/hydro/districts/BD1?max_ord_flow=4").json()
    assert [l["hyriv_id"] for l in district["reach_links"]] == [3]          # the ord_flow 6 reach is filtered out
    assert district["summary"]["evidence_status"] == "UNVERIFIED"
    assert client.get("/api/v1/hydro/districts/NOPE").status_code == 404
    assert client.get("/api/v1/hydro/stations/site-a").json()["evidence_status"] == "CANDIDATE"


def test_rerunning_an_import_creates_no_duplicates(client, processed):
    run(processed)
    first = {n: count(n) for n in ("hydro_reaches", "hydro_basins", "hydro_district_reach_links", "hydro_stations")}
    run(processed)
    assert {n: count(n) for n in first} == first
    assert count("hydro_imports") == 2


def test_failed_import_is_visible_and_not_served(client, processed):
    run(processed)
    with pytest.raises(RuntimeError):
        run(processed, fail_after=1)
    assert client.get("/api/v1/hydro/status").json()["imported"] is False
    assert client.get("/api/v1/hydro/stations").status_code == 503


def test_import_is_refused_for_invalid_data_and_for_atlas(tmp_path, processed):
    write_processed(tmp_path / "bad", bad=True)
    with pytest.raises(importer.ImportRefused):
        run(tmp_path / "bad")
    assert count("hydro_reaches") == 0
    with pytest.raises(importer.ImportRefused):
        importer.run_import("mongodb+srv://example.mongodb.net", "x", processed)


def test_prune_removes_only_documents_missing_from_the_source(client, processed):
    run(processed)
    with MongoClient(settings.MONGODB_URI) as m:
        m[settings.MONGODB_DATABASE]["hydro_reaches"].insert_one({"_id": 777, "source": {"NEXT_DOWN": 0}})
    run(processed)
    assert count("hydro_reaches") == 5
    run(processed, prune=True)
    assert count("hydro_reaches") == 4
