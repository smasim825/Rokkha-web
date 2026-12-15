"""
Backup and restore validation (TASK 06, priority 6). Throw-away databases on the local test server and temp folders only.
A restore never goes over an existing database; production credentials and data are never involved.
"""
import json
import shutil
import subprocess
import sys
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest
from pymongo import MongoClient

from app.modules.hydro_archive import backup as B
from app.modules.hydro_archive import ffwc, gfs, gfs_noaa
from app.modules.hydro_archive.sinks import MongoSink, SinkRefused, batch_states, verify_manifests
from tests.test_archive import NOW, fetcher, page
from tests.test_archive_foundation import sidecar
from tests.test_archive_identity import with_alpha
from tests.archive_mongo import uri

T0 = datetime(2026, 1, 1, 6, tzinfo=timezone.utc)
SCRIPTS = Path(__file__).resolve().parent.parent / "scripts" / "archive"


def scratch_name(tag):
    return f"archive_{tag}_{uuid.uuid4().hex[:8]}"


@pytest.fixture
def dbs():
    created = []

    def make(tag):
        name = scratch_name(tag)
        created.append(name)
        return name

    yield make
    client = MongoClient(uri())
    for name in created:
        client.drop_database(name)


def populate(sink):
    ffwc.collect(fetcher(page()), sink, NOW)
    ffwc.collect(fetcher(with_alpha("9.99")), sink, NOW + timedelta(days=1))          # a revision
    ffwc.collect(fetcher(with_alpha("8.88")), sink, NOW + timedelta(days=2))
    hourly = [gfs.record(f"d{s}", T0 + timedelta(days=d), (T0 + timedelta(days=d)).replace(minute=0) + timedelta(hours=h), float(h % 4), {"lat": 1, "lon": 2}) for s in range(3) for d in range(2) for h in range(-2, 24)]
    gfs.archive_vintages(hourly, sink, NOW)
    sink.append(gfs.VINTAGE_STREAM, "compact", gfs.compact(hourly))
    gfs_noaa.archive_runs([gfs_noaa.run_record(sidecar())], sink, NOW)
    sink.ensure_indexes(["ffwc_observations", "gfs_vintage_docs"])          # few indexes: the shared test server has a low file limit


@pytest.fixture
def source(dbs):
    sink = MongoSink(uri(), dbs("src"))
    populate(sink)
    return sink


def counts(db):
    return {n: db[n].count_documents({}) for n in sorted(db.list_collection_names())}


def test_backup_then_restore_into_an_empty_database_reproduces_everything(source, dbs, tmp_path):
    manifest = B.backup(source.db, tmp_path / "bk")
    assert (tmp_path / "bk" / "BACKUP_COMPLETE").exists()
    assert not (tmp_path / "bk.partial").exists()
    target = dbs("dst")
    result = B.restore(tmp_path / "bk", uri(), target)
    assert result["restored_records"] == sum(m["records"] for m in manifest["collections"].values())
    assert B.verify_restore(tmp_path / "bk", uri(), target) == []
    restored = MongoClient(uri(), tz_aware=True)[target]
    for name, n in counts(source.db).items():
        assert restored[name].count_documents({}) == n, name


def test_empty_provisioned_collections_are_restored_too(source, dbs, tmp_path):
    """Regression (TASK 07 rehearsal): an administrator pre-creates every archive collection; empty ones must come back."""
    for name in ("archive_ffwc_gaps", "archive_ffwc_gaps_batches", "archive_gfs_noaa_runs_log"):
        source.db.create_collection(name)
    B.backup(source.db, tmp_path / "bk")
    target = dbs("dst")
    B.restore(tmp_path / "bk", uri(), target)
    assert B.verify_restore(tmp_path / "bk", uri(), target) == []
    names = set(MongoClient(uri())[target].list_collection_names())
    assert {"archive_ffwc_gaps", "archive_ffwc_gaps_batches", "archive_gfs_noaa_runs_log"} <= names


def test_revisions_batches_snapshots_and_indexes_survive(source, dbs, tmp_path):
    B.backup(source.db, tmp_path / "bk")
    target = dbs("dst")
    B.restore(tmp_path / "bk", uri(), target)
    sink = MongoSink(uri(), target)
    obs = sink.read_all(ffwc.STREAM)
    revs = [r for r in obs if r.get("revises")]
    assert len(revs) == 2 and all(r["revises"] in {o["_id"] for o in obs} for r in revs)                       # links resolve
    assert {r["previous_value_raw"] for r in revs} == {"7.40", "9.99"}
    assert len(sink.read_all("ffwc_raw")) == 3                                                                 # one page per distinct content
    assert verify_manifests(sink, ffwc.STREAM) == [] and verify_manifests(sink, gfs.STREAM) == []
    runs = batch_states(sink.batch_events(ffwc.STREAM))
    assert {r["state"] for r in runs.values()} == {"completed"}
    for r in obs:                                                                                               # batch-to-record link
        assert r["_batch_run"] in runs
    names = {i["name"] for i in sink.db["archive_ffwc_observations"].list_indexes()}
    assert any("station_key" in n for n in names) and any("_batch_run" in n for n in names)


def test_values_and_timestamps_are_identical_after_restore(source, dbs, tmp_path):
    B.backup(source.db, tmp_path / "bk")
    target = dbs("dst")
    B.restore(tmp_path / "bk", uri(), target)
    other = MongoClient(uri(), tz_aware=True)[target]
    for name in ("archive_ffwc_observations", "archive_gfs_forecast_vintages", "archive_gfs_vintage_docs", "archive_gfs_noaa_runs"):
        for doc in source.db[name].find({}):
            assert other[name].find_one({"_id": doc["_id"]}) == doc, name


def test_historical_queries_give_the_same_answers_after_restore(source, dbs, tmp_path):
    B.backup(source.db, tmp_path / "bk")
    target = dbs("dst")
    B.restore(tmp_path / "bk", uri(), target)
    a, b = source, MongoSink(uri(), target)
    q = lambda s: {"series": sorted((t.isoformat(), v) for t, v in gfs.series_as_of_compact(s.read_all(gfs.VINTAGE_STREAM), "d1", T0 + timedelta(days=1, hours=3)).items()),
                   "alpha": sorted((r["value_raw"], r.get("revises") is not None) for r in s.read_all(ffwc.STREAM) if r["station_name"] == "Alpha"),
                   "noaa": gfs_noaa.latest_run_as_of(s.read_all(gfs_noaa.STREAM), datetime(2026, 8, 7, 16, tzinfo=timezone.utc))["cycle"],
                   "status": ffwc.status_report(s, NOW + timedelta(days=3), fallback_dir="/nonexistent")["table_dates"]}
    assert q(a) == q(b) and q(b)["noaa"] == "t12z" and len(q(b)["series"]) > 0


def test_repeat_restore_is_refused_and_changes_nothing(source, dbs, tmp_path):
    B.backup(source.db, tmp_path / "bk")
    target = dbs("dst")
    B.restore(tmp_path / "bk", uri(), target)
    before = counts(MongoClient(uri())[target])
    with pytest.raises(B.BackupError, match="empty database"):
        B.restore(tmp_path / "bk", uri(), target)
    assert counts(MongoClient(uri())[target]) == before


def test_restore_never_goes_over_an_existing_database(source, dbs, tmp_path):
    B.backup(source.db, tmp_path / "bk")
    with pytest.raises(B.BackupError, match="empty database"):
        B.restore(tmp_path / "bk", uri(), source.db.name)                    # the very database it came from
    other = dbs("busy")
    MongoClient(uri())[other]["anything"].insert_one({"_id": 1})
    with pytest.raises(B.BackupError):
        B.restore(tmp_path / "bk", uri(), other)
    assert MongoClient(uri())[other]["anything"].count_documents({}) == 1


def test_restore_refuses_protected_and_remote_targets(source, tmp_path):
    B.backup(source.db, tmp_path / "bk")
    with pytest.raises(SinkRefused):
        B.restore(tmp_path / "bk", uri(), "hydro_check")
    with pytest.raises(SinkRefused):
        B.restore(tmp_path / "bk", "mongodb+srv://u:p@cluster.mongodb.net/", "x")


def test_a_backup_is_never_written_over_another(source, tmp_path):
    B.backup(source.db, tmp_path / "bk")
    with pytest.raises(B.BackupError, match="already exists"):
        B.backup(source.db, tmp_path / "bk")


@pytest.mark.parametrize("damage,expect", [
    ("missing_folder", "missing"), ("no_marker", "incomplete"), ("corrupt_file", "checksum"), ("truncated", "checksum"),
    ("missing_file", "missing"), ("bad_manifest", "unreadable"),
])
def test_missing_or_corrupt_backup_input_is_refused_before_anything_is_written(source, dbs, tmp_path, damage, expect):
    B.backup(source.db, tmp_path / "bk")
    bk = tmp_path / "bk"
    files = sorted(bk.glob("archive_ffwc_observations.ndjson"))
    if damage == "missing_folder":
        shutil.rmtree(bk)
    elif damage == "no_marker":
        (bk / "BACKUP_COMPLETE").unlink()
    elif damage == "corrupt_file":
        text = files[0].read_text()
        files[0].write_text(text.replace("7.40", "7.41", 1))
    elif damage == "truncated":
        data = files[0].read_bytes()
        files[0].write_bytes(data[: len(data) // 2])
    elif damage == "missing_file":
        files[0].unlink()
    elif damage == "bad_manifest":
        (bk / "BACKUP_MANIFEST.json").write_text("{not json")
    target = dbs("dst")
    with pytest.raises(B.BackupError, match=expect):
        B.restore(bk, uri(), target)
    assert MongoClient(uri())[target].list_collection_names() == []        # the target was never touched


def test_an_interrupted_restore_is_detected_and_cannot_be_resumed_over(source, dbs, tmp_path):
    B.backup(source.db, tmp_path / "bk")
    target = dbs("dst")
    with pytest.raises(B.BackupError, match="interrupted"):
        B.restore(tmp_path / "bk", uri(), target, fail_after=1)
    marks = {d["_id"] for d in MongoClient(uri())[target]["archive_restore_state"].find({})}
    assert marks == {"started"}                                            # no `completed` mark
    problems = B.verify_restore(tmp_path / "bk", uri(), target)
    assert any(p["check"] == "restore_state" for p in problems)           # verification does not call it good
    with pytest.raises(B.BackupError, match="empty database"):
        B.restore(tmp_path / "bk", uri(), target)                           # and nobody restores over the debris
    MongoClient(uri()).drop_database(target)                                 # the operator discards the scratch database ...
    B.restore(tmp_path / "bk", uri(), target)                               # ... and restarts cleanly
    assert B.verify_restore(tmp_path / "bk", uri(), target) == []


def test_an_interrupted_restore_never_shows_a_completed_batch_without_its_records(source, dbs, tmp_path):
    B.backup(source.db, tmp_path / "bk")
    target = dbs("dst")
    for stop in (1, 2000, 5000):
        MongoClient(uri()).drop_database(target)
        try:
            B.restore(tmp_path / "bk", uri(), target, fail_after=stop)
        except B.BackupError:
            pass
        sink = MongoSink(uri(), target)
        for stream in B.STREAMS:
            if f"archive_{stream}_batches" in sink.db.list_collection_names():
                assert verify_manifests(sink, stream) == []               # events are restored last, so none can over-claim


def test_verification_detects_a_restore_that_lost_data(source, dbs, tmp_path):
    B.backup(source.db, tmp_path / "bk")
    target = dbs("dst")
    B.restore(tmp_path / "bk", uri(), target)
    db = MongoClient(uri())[target]
    victim = db["archive_ffwc_observations"].find_one({"revises": {"$exists": True}})
    db["archive_ffwc_observations"].delete_one({"_id": victim["_id"]})
    db["archive_gfs_vintage_docs"].update_one({}, {"$set": {"precipitation_mm.0": 99.0}})
    found = {p["check"] for p in B.verify_restore(tmp_path / "bk", uri(), target)}
    assert {"count", "ids", "document_differs"} <= found


def test_consistent_backup_while_collectors_keep_writing(source, dbs, tmp_path):
    """Hook: a new batch is committed in the middle of the backup. Events-first never captures a completed batch without records."""
    def writer(name):
        if name.endswith("_batches"):                                      # right after the events were copied, a batch commits
            source.append(ffwc.STREAM, "late", [{"_id": f"late{i}", "station_key": "k", "observed_at": T0, "table_date": "x"} for i in range(5)])

    B.backup(source.db, tmp_path / "safe", between=writer)
    problems = self_check(tmp_path / "safe", dbs)
    assert problems == []


def test_the_unsafe_order_can_capture_a_completed_batch_without_its_records(source, dbs, tmp_path):
    """Negative control: records first. A batch that commits after the records were copied appears 'completed' with no records."""
    def writer(name):
        if name == "archive_ffwc_observations":
            source.append(ffwc.STREAM, "late", [{"_id": f"late{i}", "station_key": "k", "observed_at": T0, "table_date": "x"} for i in range(5)])

    B.backup(source.db, tmp_path / "unsafe", order="records_first", between=writer)
    problems = self_check(tmp_path / "unsafe", dbs)
    assert any(p["check"] == "manifest_vs_records" for p in problems)


def self_check(folder, dbs):
    target = dbs("chk")
    B.restore(folder, uri(), target)
    return B.verify_restore(folder, uri(), target)


def test_command_line_tools_round_trip_without_printing_a_uri(source, dbs, tmp_path):
    env = {"ARCHIVE_BACKUP_URI": uri(), "ARCHIVE_RESTORE_URI": uri(), "PATH": "/usr/bin:/bin"}
    py = sys.executable
    out = subprocess.run([py, str(SCRIPTS / "backup_archive.py"), "--database", source.db.name, "--out", str(tmp_path / "cli")], capture_output=True, text=True, env=env, cwd=SCRIPTS.parent.parent)
    assert out.returncode == 0 and uri() not in out.stdout + out.stderr
    target = dbs("cli")
    check = subprocess.run([py, str(SCRIPTS / "restore_archive.py"), "--backup", str(tmp_path / "cli"), "--database", "x", "--check-only"], capture_output=True, text=True, env=env, cwd=SCRIPTS.parent.parent)
    assert check.returncode == 0 and '"backup_ok": true' in check.stdout
    done = subprocess.run([py, str(SCRIPTS / "restore_archive.py"), "--backup", str(tmp_path / "cli"), "--database", target], capture_output=True, text=True, env=env, cwd=SCRIPTS.parent.parent)
    assert done.returncode == 0 and json.loads(done.stdout)["problems"] == []
    again = subprocess.run([py, str(SCRIPTS / "restore_archive.py"), "--backup", str(tmp_path / "cli"), "--database", target], capture_output=True, text=True, env=env, cwd=SCRIPTS.parent.parent)
    assert again.returncode != 0 and "empty database" in again.stderr + again.stdout


def test_collector_script_takes_uris_from_named_environment_variables_and_never_prints_them(dbs):
    """The scheduled path: source and sink URIs come from environment variables, not the command line or the output."""
    source_db, sink_db = dbs("srcenv"), dbs("sinkenv")
    t = datetime(2026, 1, 1, 6, tzinfo=timezone.utc)
    MongoClient(uri())[source_db]["rain_forecast_hourly"].insert_many(
        [{"site_id": "d1", "fetched_at": t, "valid_time": t + timedelta(hours=h), "precipitation_mm": 0.1 * h} for h in range(1, 5)])
    env = {"PATH": "/usr/bin:/bin", "SRC_URI_FOR_TEST": uri(), "SINK_URI_FOR_TEST": uri()}
    args = [sys.executable, str(SCRIPTS / "archive_gfs_vintages.py"), "--source-uri-env", "SRC_URI_FOR_TEST", "--source-database", source_db,
            "--sink-uri-env", "SINK_URI_FOR_TEST", "--sink-database", sink_db]
    first = subprocess.run(args, capture_output=True, text=True, env=env, cwd=SCRIPTS.parent.parent)
    assert first.returncode == 0, first.stderr[-300:]
    assert uri() not in first.stdout + first.stderr and json.loads(first.stdout)["new"] == 4
    second = subprocess.run(args, capture_output=True, text=True, env=env, cwd=SCRIPTS.parent.parent)
    assert second.returncode == 0 and json.loads(second.stdout)["new"] == 0
    missing = subprocess.run(args[:3] + ["NOT_SET_ANYWHERE"] + args[4:], capture_output=True, text=True, env=env, cwd=SCRIPTS.parent.parent)
    assert missing.returncode != 0 and "NOT_SET_ANYWHERE is not set" in missing.stderr
    # TASK 07: the real collector writes the COMPACT shape: one document holding the 4 hours, no flat rows.
    docs = list(MongoClient(uri())[sink_db]["archive_gfs_vintage_docs"].find({}))
    assert len(docs) == 1 and docs[0]["hours"] == 4 and docs[0]["init_time"] is None
    assert MongoClient(uri())[sink_db]["archive_gfs_forecast_vintages"].count_documents({}) == 0
