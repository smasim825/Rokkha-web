"""
NOAA GFS run provenance, station master data and the data-package reconciliation helpers.
Fixtures are hand-made. Checks against the real Rokkha_Data package run only if it is on this machine (else skipped).
"""
import copy
import hashlib
import json
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest

from app.modules.hydro_archive import gfs_noaa as G
from app.modules.hydro_archive import station_master as M
from app.modules.hydro_archive.sinks import FileSink

PACKAGE = Path("/home/younus/Rokkha/Rokkha_Data_package/Rokkha_Data")
UTC = timezone.utc


def sidecar(init=datetime(2026, 8, 7, 12, tzinfo=UTC), lag_h=3.6, retrieved=datetime(2026, 12, 15, 14, tzinfo=UTC), leads=range(3, 121, 3)):
    msgs, hh = [], init.strftime("%Y%m%d%H")
    published = init + timedelta(hours=lag_h)
    stamp = published.strftime("%a, %d %b %Y %H:%M:%S GMT")
    for f in leads:
        key = f"gfs.{init:%Y%m%d}/{init:%H}/atmos/gfs.t{init:%H}z.pgrb2.0p25.f{f:03d}"
        interval = "0-3" if f == 3 else "0-6" if f == 6 else f"{f - 6 if f % 6 == 0 else f - 3}-{f}"
        msgs.append({"key": key, "idx_line": f"581:100:d={hh}:TMP:2 m above ground:{f} hour fcst:", "byte_start": 100, "byte_end": 199, "s3_last_modified": stamp})
        msgs.append({"key": key, "idx_line": f"596:200:d={hh}:APCP:surface:{interval} hour acc fcst:", "byte_start": 200, "byte_end": 299, "s3_last_modified": stamp})
        last = f"0-{f // 24} day acc fcst" if f == 120 else f"0-{f} hour acc fcst"
        msgs.append({"key": key, "idx_line": f"597:300:d={hh}:APCP:surface:{last}:", "byte_start": 300, "byte_end": 399, "s3_last_modified": stamp})
    return {"forecast_issue_time_utc": init.strftime("%Y-%m-%dT%H:00:00Z"), "sha256": "a" * 64, "size_bytes": 1000, "file": "x.grib2",
            "retrieval_started_utc": retrieved.isoformat().replace("+00:00", "Z"), "retrieval_finished_utc": retrieved.isoformat().replace("+00:00", "Z"), "messages": msgs}


# ---------- GFS NOAA ----------

def test_init_time_comes_from_the_source_not_from_retrieval():
    r = G.run_record(sidecar())
    assert r["init_time"] == "2026-08-07T12:00:00+00:00" and r["cycle"] == "t12z"
    assert r["retrieval_started_at"].startswith("2026-12-15") and r["init_time"] != r["retrieval_started_at"]
    assert r["available_at"].startswith("2026-08-07T15:36")                     # publication, 3.6 h after init
    assert r["model_version"] is None and r["model_version_note"]


def test_idx_parsing_and_apcp_windows():
    assert G.parse_idx_line("596:431559500:d=2026080712:APCP:surface:6-9 hour acc fcst:")["window_start_h"] == 6
    assert G.parse_idx_line("597:1:d=2026080712:APCP:surface:0-5 day acc fcst:")["window_end_h"] == 120
    assert G.parse_idx_line("581:1:d=2026080712:TMP:2 m above ground:12 hour fcst:")["kind"] == "instant"
    with pytest.raises(ValueError):
        G.parse_idx_line("garbage")
    with pytest.raises(ValueError):
        G.parse_idx_line("1:1:d=2026080712:APCP:surface:weird step:")
    r = G.run_record(sidecar())
    classes = {(m["lead_hours"], m["apcp_window_class"]) for m in r["messages"] if m["variable"] == "APCP"}
    assert (9, "interval") in classes and (9, "cumulative") in classes and (3, "interval_equals_cumulative") in classes


def test_clean_run_has_only_informational_findings():
    codes = {i["code"] for i in G.check_run(G.run_record(sidecar()))}
    assert codes <= {"APCP_DAY_LABEL_PRESENT"}


@pytest.mark.parametrize("change,expected", [
    (lambda s: s["messages"].__setitem__(0, {**s["messages"][0], "idx_line": "581:100:d=2026080800:TMP:2 m above ground:3 hour fcst:"}), "INIT_TIME_CONFLICT"),
    (lambda s: s.update(retrieval_started_utc="2026-08-07T10:00:00Z"), "RETRIEVED_BEFORE_AVAILABLE"),
    (lambda s: s.update(messages=[m for m in s["messages"] if ".f012" not in m["key"]]), "LEADS_MISSING"),
    (lambda s: s.update(messages=[m for m in s["messages"] if ":TMP:" not in m["idx_line"]]), "VARIABLE_MISSING"),
])
def test_run_checks_catch_problems(change, expected):
    s = sidecar()
    change(s)
    assert expected in {i["code"] for i in G.check_run(G.run_record(s))}


def test_checksum_and_partial_download_detection(tmp_path):
    f = tmp_path / "x.grib2"
    data = b"x" * 1000
    f.write_bytes(data)
    s = sidecar()
    s["sha256"] = hashlib.sha256(data).hexdigest()
    assert "CHECKSUM_MISMATCH" not in {i["code"] for i in G.check_run(G.run_record(s), f)}
    f.write_bytes(data[:600])
    codes = {i["code"] for i in G.check_run(G.run_record(s), f)}
    assert {"PARTIAL_OR_WRONG_SIZE", "CHECKSUM_MISMATCH"} <= codes
    assert "FILE_ABSENT" in {i["code"] for i in G.check_run(G.run_record(s), tmp_path / "missing")}


def test_as_of_uses_publication_not_init_or_retrieval():
    r12 = G.run_record(sidecar(datetime(2026, 8, 7, 12, tzinfo=UTC)))
    r00 = G.run_record(sidecar(datetime(2026, 8, 7, 0, tzinfo=UTC), retrieved=datetime(2026, 12, 20, tzinfo=UTC)))
    runs = [r12, r00]
    # 13:00: the 12Z run exists (init) but is not published yet -> the 00Z run is the latest a forecaster could hold
    assert G.latest_run_as_of(runs, datetime(2026, 8, 7, 13, tzinfo=UTC))["cycle"] == "t00z"
    assert G.latest_run_as_of(runs, datetime(2026, 8, 7, 16, tzinfo=UTC))["cycle"] == "t12z"
    # before anything was published: nothing, even though both were retrieved later and are in the archive
    assert G.latest_run_as_of(runs, datetime(2026, 8, 7, 2, tzinfo=UTC)) is None
    # a backfilled run (retrieved in December) is still usable at its own publication time
    assert G.latest_run_as_of([r00], datetime(2026, 8, 7, 4, tzinfo=UTC)) is r00


def test_unknown_availability_is_never_usable():
    s = sidecar()
    for m in s["messages"]:
        m.pop("s3_last_modified")
    r = G.run_record(s)
    assert r["available_at"] is None and G.latest_run_as_of([r], datetime(2030, 1, 1, tzinfo=UTC)) is None


def test_run_archive_is_append_only_and_idempotent(tmp_path):
    sink = FileSink(tmp_path)
    recs = [G.run_record(sidecar(datetime(2026, 8, d, 0, tzinfo=UTC))) for d in (1, 2, 3)]
    assert G.archive_runs(recs, sink)["new"] == 3
    assert G.archive_runs(recs, sink)["new"] == 0
    # same cycle re-downloaded with a different checksum: a second record, flagged, never an overwrite
    s = sidecar(datetime(2026, 8, 1, 0, tzinfo=UTC))
    s["sha256"] = "b" * 64
    out = G.archive_runs([G.run_record(s)], sink)
    assert out["new"] == 1 and out["init_times_with_more_than_one_file"] == ["2026-08-01T00:00:00+00:00"]
    assert len(sink.read_all(G.STREAM)) == 4


# ---------- station master ----------

def rec(source="a", sid=None, name="Alpha", **kw):
    return M.station_record(source=source, name=name, record_class="physical_gauge", source_station_id=sid, **kw)


def test_missing_values_stay_missing():
    r = rec()
    assert r["lat"] is None and r["coordinate_status"] == "MISSING" and r["official_station_id"] is None and r["danger_levels"] == []
    assert r["verification_status"] == "UNVERIFIED" and r["last_verified_date"] is None
    with pytest.raises(ValueError):
        rec(lat=24.0)                                               # one coordinate alone
    with pytest.raises(ValueError):
        rec(lat=24.0, lon=90.0)                                     # a coordinate without its source


def test_same_name_in_two_sources_is_two_records_and_a_candidate_link():
    a, b = rec("bwdb", "SW1", "Kazipur"), rec("ffwc", None, "KAZIPUR")
    assert a["_id"] != b["_id"]
    links = M.exact_name_candidates([b], [a])
    assert len(links) == 1 and links[0]["status"] == "CANDIDATE" and links[0]["evidence"] == []


def test_ambiguous_names_are_flagged_not_resolved():
    left = [rec("ffwc", None, "Kazipur")]
    right = [rec("bwdb", "SW205", "Kazipur"), rec("bwdb", "SW49A", "Kazipur")]
    links = M.exact_name_candidates(left, right)
    assert len(links) == 2 and all("AMBIGUOUS" in l["note"] for l in links)
    assert {c["code"] for c in M.find_conflicts(right)} == {"NAME_UNDER_SEVERAL_IDS"}


def evidence(**kw):
    return {"type": "official_document_lists_both_ids", "document": "letter.pdf", "retrieved_at": "2027-01-05", "document_sha256": "c" * 64, **kw}


def test_verification_needs_documented_evidence():
    link = M.exact_name_candidates([rec("ffwc", None, "A")], [rec("bwdb", "SW1", "A")])[0]
    for bad in ([], [evidence(type="name_similarity")], [evidence(type="proximity")], [evidence(type="model_output")], [evidence(type="vibes")],
                [evidence(document_sha256="short")], [evidence(document="")], [evidence(retrieved_at="")]):
        with pytest.raises(M.EvidenceError):
            M.verify_link(link, bad, "me", "2027-01-05")
    with pytest.raises(M.EvidenceError):
        M.verify_link(link, [evidence()], "", "2027-01-05")
    ok = M.verify_link(link, [evidence()], "me", "2027-01-05")
    assert ok["status"] == "VERIFIED" and ok["last_verified_date"] == "2027-01-05" and link["status"] == "CANDIDATE"   # new record, old untouched


def test_candidates_cannot_be_born_verified():
    with pytest.raises(ValueError):
        M.candidate_link(rec("a", "1"), rec("b", "2"), "official_document_lists_both_ids")


def test_official_coordinates_need_matching_official_id_and_document():
    r = rec("bwdb", "SW90", "Hardinge Bridge", official_station_id="SW90")
    ev = {"type": "official_document_with_id_and_coordinates", "document": "sample.pdf", "document_sha256": "d" * 64, "official_station_id": "SW90"}
    out = M.apply_coordinate_evidence(r, 24.07944, 89.03361, ev)
    assert out["coordinate_status"] == "OFFICIAL" and r["coordinate_status"] == "MISSING"
    with pytest.raises(M.EvidenceError):
        M.apply_coordinate_evidence(r, 1.0, 1.0, {**ev, "official_station_id": "SW91"})
    with pytest.raises(M.EvidenceError):
        M.apply_coordinate_evidence(r, 1.0, 1.0, {**ev, "type": "proximity"})
    with pytest.raises(M.EvidenceError):
        M.apply_coordinate_evidence(rec("ffwc", None, "X"), 1.0, 1.0, ev)       # no official ID on the record


def test_repeated_id_with_differing_remarks_is_a_conflict_not_a_duplicate_to_drop():
    a = rec("bwdb", "SW55.1", "Rathandanga", gauge_datum="SOB=PWD + 1.33m", discriminator="row1")
    b = rec("bwdb", "SW55.1", "Rathandanga", gauge_datum="SOB=PWD - 1.33m", discriminator="row2")
    assert a["_id"] != b["_id"]
    c = M.find_conflicts([a, b])
    assert c == [{"code": "SOURCE_ID_REPEATED", "source": "bwdb", "source_station_id": "SW55.1", "records": 2, "fields_that_differ": ["gauge_datum"]}]


def test_danger_level_keeps_period_unknown_and_unit():
    d = M.danger_level(10.5, "mMSL", "bulletin", "2026-06-02")
    assert d["effective_from"] is None and d["effective_to"] is None
    with pytest.raises(ValueError):
        M.danger_level(10.5, "ft", "x", "y")


# ---------- package reconciliation ----------

@pytest.mark.skipif(not PACKAGE.exists(), reason="Rokkha_Data package not on this machine")
def test_reconcile_reproduces_documented_findings(tmp_path):
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "scripts" / "archive"))
    import reconcile_data_package as R
    out = tmp_path / "r.json"
    sys.argv = ["x", str(PACKAGE), "--out", str(out)]
    R.main()
    r = json.loads(out.read_text())
    assert r["bwdb_stations"]["records"] == 363 and r["bwdb_stations"]["unique_ids"] == 362 and r["bwdb_stations"]["duplicate_ids"] == ["SW55.1"]
    assert r["ffwc_inventory"]["records"] == 127 and r["ffwc_inventory"]["with_official_id"] == 0
    assert r["nlrc510"]["rows_after_header"] == 98 and r["gfs"]["sidecars"] == 14
    assert r["checksums"]["digest_mismatch"] == []
    assert r["gfs"]["gribs_present"] == 0                                    # the GRIB files are not in the package
    assert all(x["init_matches_sidecar"] for x in r["gfs"]["runs"])
