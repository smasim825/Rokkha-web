"""
Concurrent collectors and partial-batch recovery (TASK 06, priority 3). Isolated temp folders and throw-away databases.

What is demonstrated here is what these tests show, in these configurations: MongoDB (threads, separate clients) and the file sink
(separate processes, one machine). Nothing here proves behaviour across machines sharing one folder.
"""
import multiprocessing
import threading
from datetime import datetime, timedelta, timezone

import pytest

from app.modules.hydro_archive import ffwc
from app.modules.hydro_archive.sinks import (FileSink, MongoSink, batch_states, recover_batches, verify_manifests)
from tests.test_archive import NOW, fetcher, page
from tests.test_archive_identity import with_alpha
from tests.archive_mongo import uri
from tests.test_archive_recovery import any_sink, mongo_sink  # noqa: F401


def unique_page(i):
    return page(rows=[("R", f"Station{i}x{k}", "5.00", ["1.00", f"2.{k}0"]) for k in range(3)])


def stream_ids(sink, stream=ffwc.STREAM):
    return [r["_id"] for r in sink.read_all(stream)]


def run_pair(make_sinks, html_for_round, rounds):
    """Two collectors per round, released together by a barrier inside their fetch."""
    results = []
    for i in range(rounds):
        barrier = threading.Barrier(2)

        def fetch(url, html=html_for_round(i)):
            barrier.wait(timeout=10)
            return 200, html.encode()

        out = [None, None]

        def work(k):
            out[k] = ffwc.collect(fetch, make_sinks[k], NOW + timedelta(seconds=k))

        threads = [threading.Thread(target=work, args=(k,)) for k in range(2)]
        [t.start() for t in threads]
        [t.join(30) for t in threads]
        results.append(out)
    return results


def test_two_mongo_collectors_same_observations_create_no_duplicates(mongo_sink):
    sinks = [MongoSink(uri(), mongo_sink.db.name), MongoSink(uri(), mongo_sink.db.name)]
    results = run_pair(sinks, unique_page, 15)
    rows = mongo_sink.read_all(ffwc.STREAM)
    assert len(rows) == 15 * 6 == len({r["_id"] for r in rows})
    assert all(r["status"] in ("ok",) for pair in results for r in pair)
    # between them, exactly one collector inserted each record
    assert sum(r["new"] for pair in results for r in pair) >= 15 * 6      # both may *classify* it as new; the database decided who inserted
    done = [e for e in mongo_sink.batch_events(ffwc.STREAM) if e["state"] == "completed"]
    assert sum(e["inserted"] for e in done) == 15 * 6
    assert verify_manifests(mongo_sink, ffwc.STREAM) == []


def test_two_mongo_collectors_same_revision_store_it_once(mongo_sink):
    ffwc.collect(fetcher(page()), mongo_sink, NOW)
    sinks = [MongoSink(uri(), mongo_sink.db.name), MongoSink(uri(), mongo_sink.db.name)]
    run_pair(sinks, lambda i: with_alpha("9.99"), 1)
    revs = [r for r in mongo_sink.read_all(ffwc.STREAM) if r.get("revises")]
    assert len(revs) == 1 and revs[0]["value_raw"] == "9.99"


def _file_collector(root, html, barrier, index, queue):
    barrier.wait(timeout=20)
    r = ffwc.collect(fetcher(html), FileSink(root), NOW + timedelta(seconds=index))
    queue.put((r["status"], r["new"]))


def test_file_sink_processes_do_not_duplicate_each_other(tmp_path):
    ctx = multiprocessing.get_context("fork")
    for i in range(6):
        barrier, queue = ctx.Barrier(3), ctx.Queue()
        procs = [ctx.Process(target=_file_collector, args=(tmp_path, unique_page(i), barrier, k, queue)) for k in range(3)]
        [p.start() for p in procs]
        [p.join(60) for p in procs]
        assert all(p.exitcode == 0 for p in procs)
    ids = stream_ids(FileSink(tmp_path))
    assert len(ids) == 6 * 6 == len(set(ids))                             # no duplicate line in any batch file
    assert verify_manifests(FileSink(tmp_path), ffwc.STREAM) == []


def test_two_collectors_may_use_the_same_batch_name_without_corrupting_state(any_sink):
    recs = [{"_id": f"r{i}", "v": i} for i in range(20)]
    barrier = threading.Barrier(2)
    out = []

    def work():
        barrier.wait(timeout=10)
        out.append(any_sink.append("s", "same-name", recs))

    threads = [threading.Thread(target=work) for _ in range(2)]
    [t.start() for t in threads]
    [t.join(30) for t in threads]
    assert sorted(out) == [0, 20]                                         # exactly one of them inserted everything
    assert len(any_sink.read_all("s")) == 20
    runs = batch_states(any_sink.batch_events("s"))
    assert len(runs) == 2 and {r["state"] for r in runs.values()} == {"completed"}
    assert len({r["run_id"] for r in runs.values()}) == 2                 # two distinct runs, two manifests, none overwritten
    assert verify_manifests(any_sink, "s") == []


def test_a_restarted_collector_finishes_while_the_first_is_still_paused(any_sink):
    """Collector A has classified the page and is held; B (a restart) runs to the end; A then resumes. No duplicates."""
    html = page()
    gate = threading.Event()
    arrived = threading.Event()

    class Paused:
        def __getattr__(self, name):
            return getattr(any_sink, name)

        def append(self, stream, batch, records):
            if stream == ffwc.STREAM:
                arrived.set()
                gate.wait(10)
            return any_sink.append(stream, batch, records)

    first = []
    a = threading.Thread(target=lambda: first.append(ffwc.collect(fetcher(html), Paused(), NOW)))
    a.start()
    assert arrived.wait(10)
    second = ffwc.collect(fetcher(html), any_sink, NOW + timedelta(minutes=1))
    gate.set()
    a.join(30)
    assert second["status"] == "ok" and first[0]["status"] == "ok"
    ids = stream_ids(any_sink)
    assert len(ids) == 6 == len(set(ids))
    inserted = sorted(e["inserted"] for e in any_sink.batch_events(ffwc.STREAM) if e["state"] == "completed")
    assert inserted == [0, 6]


# ---------- partial batches ----------

class Crash(BaseException):
    """A process dying: it is not an Exception, so no `except Exception` cleanup runs, like a kill."""


class PartialCollection:
    def __init__(self, real, keep):
        self.real, self.keep = real, keep

    def insert_many(self, docs, **kw):
        self.real.insert_many(docs[: self.keep], **kw)
        raise Crash()

    def __getattr__(self, name):
        return getattr(self.real, name)


class CrashingDb:
    def __init__(self, real, collection, keep):
        self.real, self.collection, self.keep = real, collection, keep

    def __getitem__(self, name):
        return PartialCollection(self.real[name], self.keep) if name == self.collection else self.real[name]

    def __getattr__(self, name):
        return getattr(self.real, name)


def later():
    return datetime.now(timezone.utc) + timedelta(hours=2)


def test_mongo_crash_mid_insert_is_identifiable_and_a_retry_completes_it(mongo_sink):
    ffwc.collect(fetcher(page()), mongo_sink, NOW)
    real_db = mongo_sink.db
    mongo_sink.db = CrashingDb(real_db, "archive_ffwc_observations", 3)
    new_page = page(rows=[(f"R", f"Fresh{k}", "5.00", ["1.00", "1.10"]) for k in range(3)])     # 6 new records
    with pytest.raises(Crash):
        ffwc.collect(fetcher(new_page), mongo_sink, NOW + timedelta(days=1))
    mongo_sink.db = real_db
    # 1. identifiable, 2. not mistaken for complete, 3. earlier and partial records preserved
    runs = batch_states(mongo_sink.batch_events(ffwc.STREAM), now=later())
    crashed = [r for r in runs.values() if r["state"] == "recovery_required"]
    assert len(crashed) == 1 and crashed[0]["offered"] == 6
    assert not any(r["state"] == "completed" and r["run_id"] == crashed[0]["run_id"] for r in runs.values())
    assert len(mongo_sink.read_all(ffwc.STREAM)) == 6 + 3
    assert mongo_sink.count_for_run(ffwc.STREAM, crashed[0]["run_id"]) == 3
    # 4. the retry duplicates nothing and 5. completes the missing records
    retry = ffwc.collect(fetcher(new_page), mongo_sink, NOW + timedelta(days=1, hours=1))
    assert retry["status"] == "ok"
    ids = stream_ids(mongo_sink)
    assert len(ids) == 12 == len(set(ids))
    # 6. the manifest says what happened: the crashed run stays unfinished until recovery states what it found
    found = recover_batches(mongo_sink, ffwc.STREAM, now=later())
    assert found == [{"run_id": crashed[0]["run_id"], "found": 3, "offered": 6}]
    final = batch_states(mongo_sink.batch_events(ffwc.STREAM), now=later())
    assert final[crashed[0]["run_id"]]["state"] == "recovered"
    recovered_event = [e for e in mongo_sink.batch_events(ffwc.STREAM) if e["state"] == "recovered"][0]
    assert recovered_event["complete"] is False                            # recovery does not claim the crashed run finished
    assert recover_batches(mongo_sink, ffwc.STREAM, now=later()) == []     # repeating recovery changes nothing
    assert verify_manifests(mongo_sink, ffwc.STREAM) == []


def test_file_crash_before_rename_leaves_a_visible_unfinished_run_and_no_visible_records(tmp_path, monkeypatch):
    from app.modules.hydro_archive import sinks as S
    sink = FileSink(tmp_path)
    ffwc.collect(fetcher(page()), sink, NOW)
    real_rename = S.os.rename

    def dying_rename(src, dst):
        if "ffwc_observations" in str(dst):                              # only the observations batch dies; the raw page is saved
            raise Crash()
        return real_rename(src, dst)

    monkeypatch.setattr(S.os, "rename", dying_rename)
    new_page = page(rows=[("R", "Fresh", "5.00", ["1.00", "1.10"])])
    with pytest.raises(Crash):
        ffwc.collect(fetcher(new_page), sink, NOW + timedelta(days=1))
    monkeypatch.undo()
    assert len(sink.read_all(ffwc.STREAM)) == 6                           # the half-written batch is not readable
    assert list((tmp_path / ffwc.STREAM / "batches").glob(".*.tmp"))      # but it is visible on disk as a temp file
    runs = batch_states(sink.batch_events(ffwc.STREAM), now=later())
    crashed = [r for r in runs.values() if r["state"] == "recovery_required"]
    assert len(crashed) == 1
    retry = ffwc.collect(fetcher(new_page), sink, NOW + timedelta(days=1, hours=1))
    assert retry["status"] == "ok" and len(sink.read_all(ffwc.STREAM)) == 8
    assert recover_batches(sink, ffwc.STREAM, now=later())[0]["found"] == 0
    assert verify_manifests(sink, ffwc.STREAM) == []


def test_a_young_unfinished_run_is_in_progress_not_recovery_required(mongo_sink):
    mongo_sink.add_event("s", {"_id": "r1|started", "stream": "s", "run_id": "r1", "batch": "b", "state": "started", "at": datetime.now(timezone.utc), "offered": 3, "ids_digest": "x"})
    assert batch_states(mongo_sink.batch_events("s"))["r1"]["state"] == "in_progress"
    assert recover_batches(mongo_sink, "s") == []                         # never touches a run that may still be working
    assert batch_states(mongo_sink.batch_events("s"), now=later())["r1"]["state"] == "recovery_required"


def test_completed_is_written_only_after_every_record_is_stored(mongo_sink):
    order = []
    real_db = mongo_sink.db

    class Spy:
        def __init__(self, c, name):
            self.c, self.name = c, name

        def insert_many(self, *a, **k):
            r = self.c.insert_many(*a, **k)
            order.append("records")
            return r

        def insert_one(self, doc, *a, **k):
            order.append(doc.get("state", "log"))
            return self.c.insert_one(doc, *a, **k)

        def __getattr__(self, n):
            return getattr(self.c, n)

    class SpyDb:
        def __getitem__(self, name):
            return Spy(real_db[name], name)

        def __getattr__(self, n):
            return getattr(real_db, n)

    mongo_sink.db = SpyDb()
    mongo_sink.append("s", "b", [{"_id": "1"}, {"_id": "2"}])
    assert order == ["started", "records", "completed"]
