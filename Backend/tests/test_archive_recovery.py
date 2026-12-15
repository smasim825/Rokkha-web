"""
Recovery and persistence tests for the archive, on ISOLATED data only: temp folders and a throw-away database on the
local test server (never Atlas, never hydro_check, never an existing collection). The database is dropped afterwards.
"""
import os
import uuid
from datetime import datetime, timedelta, timezone

import pytest
from pymongo import MongoClient

from app.modules.hydro_archive import ffwc, gfs
from app.modules.hydro_archive import sinks as sinks_module
from app.modules.hydro_archive.sinks import FileSink, MongoSink
from tests.archive_mongo import uri
from tests.test_archive import NOW, boom, fetcher, page



@pytest.fixture
def mongo_sink():
    name = f"archive_recovery_{uuid.uuid4().hex[:10]}"
    sink = MongoSink(uri(), name)
    yield sink
    MongoClient(uri()).drop_database(name)


@pytest.fixture(params=["file", "mongo"])
def any_sink(request, tmp_path):
    if request.param == "file":
        yield FileSink(tmp_path)
    else:
        name = f"archive_recovery_{uuid.uuid4().hex[:10]}"
        sink = MongoSink(uri(), name)
        yield sink
        MongoClient(uri()).drop_database(name)


def ids(sink):
    return [r["_id"] for r in sink.read_all(ffwc.STREAM)]


class CrashingSink:
    """Writes only the first `keep` records of the next append, then fails like a dropped connection."""

    def __init__(self, inner, keep):
        self.inner, self.keep, self.armed = inner, keep, True

    def append(self, stream, batch, records):
        if self.armed and stream == ffwc.STREAM:
            self.armed = False
            self.inner.append(stream, batch, records[: self.keep])
            raise ConnectionError("connection lost mid-write")
        return self.inner.append(stream, batch, records)

    def __getattr__(self, name):
        return getattr(self.inner, name)


def test_success_then_repeat_is_idempotent(any_sink):
    assert ffwc.collect(fetcher(page()), any_sink, NOW)["new"] == 6
    again = ffwc.collect(fetcher(page()), any_sink, NOW + timedelta(hours=2))
    assert again["new"] == 0 and again["revisions"] == 0
    assert len(ids(any_sink)) == 6 == len(set(ids(any_sink)))


@pytest.mark.parametrize("bad", [boom, fetcher("x", 503), fetcher("<html>no table</html>"), fetcher(page(unit=False)), fetcher(b"\x00\xff garbage")])
def test_failures_never_touch_existing_records(any_sink, bad):
    ffwc.collect(fetcher(page()), any_sink, NOW)
    before = sorted(ids(any_sink))
    result = ffwc.collect(bad, any_sink, NOW + timedelta(days=1))
    assert result["status"] in ("failed", "unparsed")
    assert sorted(ids(any_sink)) == before
    assert any_sink.read_log(ffwc.LOG)[-1]["status"] == result["status"]
    # and the next good run still works
    assert ffwc.collect(fetcher(page()), any_sink, NOW + timedelta(days=2))["status"] == "ok"
    assert sorted(ids(any_sink)) == before


def test_partial_batch_failure_recovers_without_duplicates(any_sink):
    crashing = CrashingSink(any_sink, keep=2)
    first = ffwc.collect(fetcher(page()), crashing, NOW)
    assert first["status"] == "storage_failed" and "ConnectionError" in first["error"]     # logged, not raised
    assert len(ids(any_sink)) == 2                                                    # a partial batch exists
    second = ffwc.collect(fetcher(page()), crashing, NOW + timedelta(hours=1))
    assert second["status"] == "ok" and second["new"] == 4                            # only the missing four
    assert len(ids(any_sink)) == 6 == len(set(ids(any_sink)))
    assert [l["status"] for l in any_sink.read_log(ffwc.LOG)] == ["storage_failed", "ok"]


def test_file_sink_crash_before_rename_leaves_no_partial_batch(tmp_path, monkeypatch):
    sink = FileSink(tmp_path)
    ffwc.collect(fetcher(page()), sink, NOW)
    before = ids(sink)
    changed = page(rows=[("Testriver", "Delta", "4.00", ["1.00", "1.10"])])
    monkeypatch.setattr(sinks_module.os, "rename", lambda *a: (_ for _ in ()).throw(OSError("disk full")))
    result = ffwc.collect(fetcher(changed), sink, NOW + timedelta(days=1))
    assert result["status"] == "storage_failed"
    monkeypatch.undo()
    assert ids(sink) == before                                                        # nothing half-written is read back
    assert ffwc.collect(fetcher(changed), sink, NOW + timedelta(days=1, hours=1))["status"] == "ok"
    assert len(ids(sink)) == len(before) + 2 == len(set(ids(sink)))


def test_revised_reading_is_kept_beside_the_original(any_sink):
    ffwc.collect(fetcher(page()), any_sink, NOW)
    revised = page(rows=[("Testriver", "Alpha", "10.50", ["7.25", "9.99"]), ("Testriver", "Beta", "5.00", ["0.00", "-0.20"]), ("Other", "Gamma", "3.00", ["-", "2.10"])])
    assert ffwc.collect(fetcher(revised), any_sink, NOW + timedelta(hours=5))["revisions"] == 1
    alpha = [r for r in any_sink.read_all(ffwc.STREAM) if r["station_name"] == "Alpha"]
    assert {r["value_raw"] for r in alpha} == {"7.25", "7.40", "9.99"}


def test_same_revision_seen_again_is_not_stored_again(any_sink):
    ffwc.collect(fetcher(page()), any_sink, NOW)
    revised = page(rows=[("Testriver", "Alpha", "10.50", ["7.25", "9.99"]), ("Testriver", "Beta", "5.00", ["0.00", "-0.20"]), ("Other", "Gamma", "3.00", ["-", "2.10"])])
    for hours in (5, 6, 7):
        ffwc.collect(fetcher(revised), any_sink, NOW + timedelta(hours=hours))
    assert len([r for r in any_sink.read_all(ffwc.STREAM) if r["station_name"] == "Alpha" and r["value_raw"] == "9.99"]) == 1


def test_gfs_archive_recovers_after_partial_write(any_sink):
    """Compact shape (TASK 07): two sites per vintage, so a vintage batch holds two documents and can be half written."""
    t0 = datetime(2026, 1, 1, 6, tzinfo=timezone.utc)
    docs = [{"site_id": s, "fetched_at": t0 + timedelta(days=d), "valid_time": t0 + timedelta(days=d, hours=h), "precipitation_mm": 1.0}
            for s in ("d1", "d2") for d in range(3) for h in range(1, 5)]

    class Crash(CrashingSink):
        last_run_id = None

        def append(self, stream, batch, records):
            if self.armed and stream == gfs.VINTAGE_STREAM and batch.startswith("vin_20260102"):
                self.armed = False
                self.inner.append(stream, batch, records[:1])
                raise OSError("died")
            out = self.inner.append(stream, batch, records)
            self.last_run_id = self.inner.last_run_id
            return out

    sink = Crash(any_sink, 0)
    with pytest.raises(OSError):
        gfs.archive_vintages(docs, sink, NOW)
    partial = len(gfs.all_hours(any_sink))
    assert partial == 12                                                                # first vintage whole (8), second half (4)
    gfs.archive_vintages(docs, sink, NOW)
    final = gfs.all_hours(any_sink)
    assert len(final) == 24 == len({r["_id"] for r in final})
    stored = [h for d in any_sink.read_all(gfs.VINTAGE_STREAM) for h in d["valid_times"]]
    assert len(stored) == 24                                                            # no hour stored twice


def test_mongo_batch_provenance_and_indexes(mongo_sink):
    ffwc.collect(fetcher(page()), mongo_sink, NOW)
    rows = mongo_sink.read_all(ffwc.STREAM)
    assert all(r["_batch"] and r["_batch_run"] for r in rows)
    events = list(mongo_sink.db["archive_ffwc_observations_batches"].find({}))
    assert sorted(e["state"] for e in events) == ["completed", "started"]
    done = [e for e in events if e["state"] == "completed"][0]
    assert done["inserted"] == 6 and done["skipped_existing"] == 0
    mongo_sink.ensure_indexes(["ffwc_observations"])
    mongo_sink.ensure_indexes(["ffwc_observations"])  # idempotent
    names = {i["name"] for i in mongo_sink.db["archive_ffwc_observations"].list_indexes()}
    assert "_id_" in names and any("station_key" in n for n in names)


def test_mongo_sink_has_no_update_or_delete_path():
    forbidden = ("update", "delete", "replace", "drop", "remove")
    import inspect
    source = inspect.getsource(MongoSink)
    for word in forbidden:
        assert f".{word}" not in source.replace("drop_database", ""), word


def test_mongo_sink_only_creates_archive_collections(mongo_sink):
    ffwc.collect(fetcher(page()), mongo_sink, NOW)
    gfs.archive_vintages([{"site_id": "d", "fetched_at": NOW, "valid_time": NOW + timedelta(hours=2), "precipitation_mm": 0.0}], mongo_sink, NOW)
    assert all(n.startswith("archive_") for n in mongo_sink.db.list_collection_names())


def test_mongo_times_come_back_timezone_aware(mongo_sink):
    gfs.archive_vintages([{"site_id": "d", "fetched_at": NOW, "valid_time": NOW + timedelta(hours=2), "precipitation_mm": 0.0}], mongo_sink, NOW)
    d = mongo_sink.read_all(gfs.VINTAGE_STREAM)[0]
    assert d["fetched_at"].tzinfo is not None and d["valid_times"][0].tzinfo is not None
    r = gfs.expand([d])[0]
    assert r["fetched_at"].tzinfo is not None and gfs.build_series_as_of([r], "d", NOW + timedelta(hours=1))
