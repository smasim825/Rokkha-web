"""
TASK 07, priority 1: the GFS collector writes the COMPACT shape (one document per site and vintage). Both sinks.
Hand-made source documents in the shape of the app's rain_forecast_hourly collection. Isolated storage only.
"""
import threading
from datetime import datetime, timedelta, timezone

import pytest

from app.modules.hydro_archive import gfs
from app.modules.hydro_archive.sinks import FileSink, recover_batches, verify_manifests
from tests.test_archive_recovery import any_sink, mongo_sink  # noqa: F401  (fixtures)

T0 = datetime(2026, 7, 1, 6, 0, 0, 120000, tzinfo=timezone.utc)      # retrieval time with milliseconds, as the app stores it
NOW = T0 + timedelta(days=5)


def source(site, fetched, hours, mm=lambda h: round(0.1 * h, 3), run="run-1"):
    return [{"site_id": site, "fetched_at": fetched, "valid_time": fetched.replace(microsecond=0, second=0, minute=0) + timedelta(hours=h),
             "precipitation_mm": mm(h), "grid_location": {"type": "Point", "coordinates": [90.1, 23.7]}, "run_id": run}
            for h in hours]


def flat_reference(docs):
    """What the TASK 04-06 collector stored for the same source documents."""
    return {r["_id"]: r for r in gfs.from_stored_documents(docs)}


def test_the_collector_writes_compact_documents_not_flat_rows(any_sink):
    docs = source("d1", T0, range(-2, 94))
    r = gfs.archive_vintages(docs, any_sink, NOW)
    assert r["shape"] == "compact" and r["new"] == 96 and r["new_documents"] == 1 and r["vintages_added"] == 1
    assert any_sink.read_all(gfs.STREAM) == []                                         # nothing in the flat stream
    (doc,) = any_sink.read_all(gfs.VINTAGE_STREAM)
    assert doc["hours"] == 96 and len(doc["valid_times"]) == len(doc["precipitation_mm"]) == 96


def test_repeated_collection_adds_nothing(any_sink):
    docs = source("d1", T0, range(1, 25)) + source("d2", T0, range(1, 25))
    gfs.archive_vintages(docs, any_sink, NOW)
    for _ in range(3):
        again = gfs.archive_vintages(docs, any_sink, NOW)
        assert again["new"] == 0 and again["new_documents"] == 0 and again["already_archived"] == 48
    assert len(any_sink.read_all(gfs.VINTAGE_STREAM)) == 2


def test_several_vintages_of_one_site_are_all_kept_and_never_overwritten(any_sink):
    v = [T0 + timedelta(hours=6 * i) for i in range(4)]
    for i, t in enumerate(v):
        gfs.archive_vintages(source("d1", t, range(1, 25), mm=lambda h, i=i: float(i)), any_sink, NOW)
    docs = any_sink.read_all(gfs.VINTAGE_STREAM)
    assert len(docs) == 4 and len({d["vintage_key"] for d in docs}) == 4
    for i, t in enumerate(v):                                                          # each vintage keeps its own values
        rows, conflicts = gfs.vintage_hours(any_sink, "d1", t)
        assert conflicts == [] and {r["precipitation_mm"] for r in rows} == {float(i)}


def test_two_retrieval_times_are_never_one_vintage_even_a_millisecond_apart(any_sink):
    a, b = T0, T0 + timedelta(milliseconds=1)
    gfs.archive_vintages(source("d1", a, range(1, 5), mm=lambda h: 1.0) + source("d1", b, range(1, 5), mm=lambda h: 2.0), any_sink, NOW)
    keys = {d["vintage_key"] for d in any_sink.read_all(gfs.VINTAGE_STREAM)}
    assert keys == {gfs.vintage_key("d1", a), gfs.vintage_key("d1", b)}


def test_several_sites_in_one_vintage_are_separate_documents(any_sink):
    docs = [d for s in ("d1", "d2", "d3") for d in source(s, T0, range(1, 25))]
    gfs.archive_vintages(docs, any_sink, NOW)
    stored = any_sink.read_all(gfs.VINTAGE_STREAM)
    assert sorted(d["site_id"] for d in stored) == ["d1", "d2", "d3"]
    assert len({d["_batch_run"] for d in stored}) == 1                                 # one batch per retrieval time


def test_metadata_and_provenance_are_kept(any_sink):
    gfs.archive_vintages(source("d1", T0, [-1, 0, 1, 2], mm=lambda h: None if h == 2 else 0.5, run="abc"), any_sink, NOW)
    (d,) = any_sink.read_all(gfs.VINTAGE_STREAM)
    assert d["source"] == gfs.SOURCE and d["source_run_id"] == "abc" and d["grid_location"]["coordinates"] == [90.1, 23.7]
    assert d["unit"] == "mm" and d["accumulation"] == "1 h, the hour ending at valid_time"
    assert d["accumulation_kind"] == "interval" and d["interval_hours"] == 1
    assert d["precipitation_mm"][-1] is None and "HAS_MISSING_VALUES" in d["quality_flags"]   # missing is never 0
    assert d["_batch"] and d["_batch_run"]
    assert verify_manifests(any_sink, gfs.VINTAGE_STREAM) == []


def test_initialisation_time_is_unknown_and_never_replaced_by_retrieval_time(any_sink):
    gfs.archive_vintages(source("d1", T0, range(1, 4)), any_sink, NOW)
    (d,) = any_sink.read_all(gfs.VINTAGE_STREAM)
    assert d["init_time"] is None and d["model_run_time"] is None and "INIT_TIME_UNKNOWN" in d["quality_flags"]
    assert "does not report" in d["init_time_status"]
    assert gfs._t(d["fetched_at"]) == T0 and "retrieval" not in str(d["init_time"])
    assert "fetched_at" in d["retrieval_time_basis"]


def test_valid_time_lead_and_before_fetch_are_identical_to_the_flat_records(any_sink):
    docs = source("d1", T0, range(-3, 50))
    gfs.archive_vintages(docs, any_sink, NOW)
    reference = flat_reference(docs)
    hours = {r["_id"]: r for r in gfs.expand(any_sink.read_all(gfs.VINTAGE_STREAM))}
    assert set(hours) == set(reference)
    for i, r in reference.items():
        h = hours[i]
        assert (gfs._t(h["valid_time"]), h["lead_hours"], h["before_fetch"], h["precipitation_mm"], h["missing"]) == \
               (r["valid_time"], r["lead_hours"], r["before_fetch"], r["precipitation_mm"], r["missing"])


def test_interval_values_and_derived_cumulative_totals():
    t = T0.replace(minute=0, second=0, microsecond=0)
    series = {t + timedelta(hours=1): 1.0, t + timedelta(hours=2): 0.0, t + timedelta(hours=3): 2.5, t + timedelta(hours=4): None,
              t + timedelta(hours=5): 1.0}
    total = gfs.cumulative_mm(series)
    assert [total[k] for k in sorted(total)] == [1.0, 1.0, 3.5, None, None]       # unknown after a missing hour, not 0
    assert series[t + timedelta(hours=3)] == 2.5                                    # stored values stay 1-hour intervals


def test_non_contiguous_hours_are_flagged_and_each_keeps_its_own_window(any_sink):
    gfs.archive_vintages(source("d1", T0, [1, 2, 5, 6]), any_sink, NOW)
    (d,) = any_sink.read_all(gfs.VINTAGE_STREAM)
    assert "NON_CONTIGUOUS_HOURS" in d["quality_flags"] and len(d["valid_times"]) == 4


def test_a_vintage_that_arrives_in_two_parts_keeps_every_hour_once(any_sink):
    gfs.archive_vintages(source("d1", T0, range(1, 30)), any_sink, NOW)               # the source was still being written
    second = gfs.archive_vintages(source("d1", T0, range(1, 97)), any_sink, NOW)
    assert second["new"] == 67
    stored = [t for d in any_sink.read_all(gfs.VINTAGE_STREAM) for t in d["valid_times"]]
    assert len(stored) == 96 == len(set(map(str, stored)))
    rows, conflicts = gfs.vintage_hours(any_sink, "d1", T0)
    assert len(rows) == 96 and conflicts == []


def test_concurrent_collectors_store_each_document_once(mongo_sink):
    from app.modules.hydro_archive.sinks import MongoSink
    from tests.archive_mongo import uri
    docs = [d for s in ("d1", "d2", "d3", "d4") for d in source(s, T0, range(1, 97))]
    barrier, results = threading.Barrier(4), []

    def worker():
        sink = MongoSink(uri(), mongo_sink.db.name)
        barrier.wait()
        results.append(gfs.archive_vintages(docs, sink, NOW))

    threads = [threading.Thread(target=worker) for _ in range(4)]
    [t.start() for t in threads]
    [t.join() for t in threads]
    stored = mongo_sink.read_all(gfs.VINTAGE_STREAM)
    assert len(stored) == 4 and sum(r["new"] for r in results) == 384
    assert verify_manifests(mongo_sink, gfs.VINTAGE_STREAM) == []


def test_partial_batch_failure_is_visible_and_a_retry_completes_it(any_sink):
    docs = [d for s in ("d1", "d2", "d3") for d in source(s, T0, range(1, 25))]

    class Dies:
        last_run_id = None

        def __init__(self, inner):
            self.inner, self.armed = inner, True

        def append(self, stream, batch, records):
            if self.armed:
                self.armed = False
                self.inner.append(stream, batch, records[:1])
                raise ConnectionError("lost mid-write")
            out = self.inner.append(stream, batch, records)
            self.last_run_id = self.inner.last_run_id
            return out

        def __getattr__(self, name):
            return getattr(self.inner, name)

    with pytest.raises(ConnectionError):
        gfs.archive_vintages(docs, Dies(any_sink), NOW)
    assert len(any_sink.read_all(gfs.VINTAGE_STREAM)) == 1
    retry = gfs.archive_vintages(docs, any_sink, NOW)
    assert retry["new"] == 48 and len(gfs.all_hours(any_sink)) == 72


def test_interrupted_collection_is_identified_and_recovered(mongo_sink, monkeypatch):
    """Process death mid-insert (a BaseException skips the sink's own failure handling, like a killed process)."""
    from pymongo.collection import Collection

    from app.modules.hydro_archive.sinks import batch_states
    docs = [d for s in ("d1", "d2") for d in source(s, T0, range(1, 25))]
    real = Collection.insert_many

    class Died(BaseException):
        pass

    def crash(self, documents, ordered=True, **kw):
        if self.name == "archive_gfs_vintage_docs":
            real(self, documents[:1], ordered=ordered)
            raise Died()
        return real(self, documents, ordered=ordered, **kw)

    monkeypatch.setattr(Collection, "insert_many", crash)
    with pytest.raises(Died):
        gfs.archive_vintages(docs, mongo_sink, NOW)
    monkeypatch.setattr(Collection, "insert_many", real)
    later = datetime.now(timezone.utc) + timedelta(hours=2)
    assert [r["state"] for r in batch_states(mongo_sink.batch_events(gfs.VINTAGE_STREAM), later).values()] == ["recovery_required"]
    (found,) = recover_batches(mongo_sink, gfs.VINTAGE_STREAM, later)
    assert (found["found"], found["offered"]) == (1, 2)                                   # stated, not marked complete
    assert recover_batches(mongo_sink, gfs.VINTAGE_STREAM, later) == []                   # repeatable
    retry = gfs.archive_vintages(docs, mongo_sink, NOW)
    assert retry["new"] == 24 and len(gfs.all_hours(mongo_sink)) == 48
    assert verify_manifests(mongo_sink, gfs.VINTAGE_STREAM) == []


# ---------- old and new readers, migration, rollback ----------

def test_old_reader_still_works_on_both_shapes(any_sink):
    docs = source("d1", T0, range(-2, 10), mm=lambda h: 1.0) + source("d1", T0 + timedelta(days=1), range(-2, 10), mm=lambda h: 9.0)
    gfs.archive_vintages(docs, any_sink, NOW)
    expanded = gfs.expand(any_sink.read_all(gfs.VINTAGE_STREAM))
    assert set(gfs.build_series_as_of(expanded, "d1", T0 + timedelta(hours=3)).values()) == {1.0}
    assert gfs.build_series_as_of(expanded, "d1", T0 - timedelta(hours=1)) == {}       # nothing available yet: no leakage


def test_new_reader_reads_flat_history_compact_data_and_both_together(any_sink):
    old = source("d1", T0, range(1, 10), mm=lambda h: 1.0)
    new = source("d1", T0 + timedelta(days=1), range(1, 10), mm=lambda h: 9.0)
    gfs.archive_vintages(old, any_sink, NOW, shape="flat")                            # history written by the TASK 06 code
    gfs.archive_vintages(new, any_sink, NOW)                                          # new data, compact
    assert set(gfs.load_series_as_of(any_sink, "d1", T0 + timedelta(hours=12)).values()) == {1.0}
    assert set(gfs.load_series_as_of(any_sink, "d1", T0 + timedelta(days=2)).values()) == {9.0}
    assert gfs.load_series_as_of(any_sink, "d1", T0 - timedelta(hours=1)) == {}
    assert gfs.latest_vintage_as_of(any_sink, "d1", T0 + timedelta(hours=12)) == T0


def test_migration_reconciles_every_value_and_keeps_the_flat_records(any_sink):
    docs = [d for s in ("d1", "d2") for i in range(3) for d in source(s, T0 + timedelta(hours=6 * i), range(-2, 30),
                                                                         mm=lambda h, i=i: None if h == 7 else round(0.3 * h + i, 3))]
    gfs.archive_vintages(docs, any_sink, NOW, shape="flat")
    before = sorted(r["_id"] for r in any_sink.read_all(gfs.STREAM))
    assert gfs.reconcile_shapes(any_sink)["ok"] is False                             # nothing migrated yet: detected
    m = gfs.migrate_flat_to_compact(any_sink)
    assert m["hours_written"] == len(before) and m["documents_written"] == 6
    rec = gfs.reconcile_shapes(any_sink)
    assert rec["ok"] and rec["flat_hours"] == rec["matched"] == len(before)
    assert sorted(r["_id"] for r in any_sink.read_all(gfs.STREAM)) == before          # flat history untouched
    again = gfs.migrate_flat_to_compact(any_sink)
    assert again["hours_written"] == 0                                                # repeatable


def test_interrupted_migration_resumes_and_never_leaves_a_wrong_value(any_sink):
    docs = [d for i in range(4) for d in source("d1", T0 + timedelta(hours=6 * i), range(1, 25), mm=lambda h, i=i: float(i))]
    gfs.archive_vintages(docs, any_sink, NOW, shape="flat")
    gfs.migrate_flat_to_compact(any_sink, max_vintages=2)                             # stopped half way
    half = gfs.reconcile_shapes(any_sink)
    assert half["missing_in_compact"] == 48 and half["value_mismatches"] == 0
    for i in range(4):                                                                # readers are right in the middle state
        assert set(gfs.load_series_as_of(any_sink, "d1", T0 + timedelta(hours=6 * i, minutes=1)).values()) == {float(i)}
    gfs.migrate_flat_to_compact(any_sink)
    assert gfs.reconcile_shapes(any_sink)["ok"]


def test_rollback_to_the_flat_shape_keeps_everything_readable(any_sink):
    gfs.archive_vintages(source("d1", T0, range(1, 10), mm=lambda h: 1.0), any_sink, NOW)                          # compact
    gfs.archive_vintages(source("d1", T0 + timedelta(days=1), range(1, 10), mm=lambda h: 2.0), any_sink, NOW, shape="flat")  # rolled back
    gfs.archive_vintages(source("d1", T0, range(1, 10), mm=lambda h: 1.0), any_sink, NOW, shape="flat")            # same vintage again
    assert set(gfs.load_series_as_of(any_sink, "d1", T0 + timedelta(hours=5)).values()) == {1.0}
    assert set(gfs.load_series_as_of(any_sink, "d1", T0 + timedelta(days=1, hours=5)).values()) == {2.0}
    rows, conflicts = gfs.vintage_hours(any_sink, "d1", T0)
    assert len(rows) == 9 and conflicts == []                                          # stored in both shapes, read once


def test_a_conflicting_value_between_shapes_is_reported_not_hidden(tmp_path):
    sink = FileSink(tmp_path)
    gfs.archive_vintages(source("d1", T0, range(1, 4), mm=lambda h: 1.0), sink, NOW)
    gfs.archive_vintages(source("d1", T0, range(1, 4), mm=lambda h: 5.0), sink, NOW, shape="flat")
    rows, conflicts = gfs.vintage_hours(sink, "d1", T0)
    assert len(conflicts) == 3
    assert gfs.reconcile_shapes(sink)["value_mismatches"] == 3


def test_the_script_rolls_back_with_one_option():
    import subprocess
    import sys
    from pathlib import Path
    out = subprocess.run([sys.executable, str(Path(__file__).resolve().parents[1] / "scripts/archive/archive_gfs_vintages.py"), "--help"],
                         capture_output=True, text=True)
    assert "--shape" in out.stdout and "rollback" in out.stdout
