"""
TASK 07, priority 2: bounded, indexed queries on a LARGE synthetic archive (private disposable MongoDB).

Evidence collected by the tests themselves:
  * every command the collector sends is recorded (pymongo command monitoring): no find without a filter on the
    archived records, and a fixed number of queries whatever the archive size (no N+1);
  * explain() of the lookups: IXSCAN, documents examined bounded by the page, not by the archive;
  * de-duplication covers OLD records (a backfill of a years-old page adds nothing that is already there);
  * memory: the new path's peak allocation versus the old full-collection read, on the same archive.
"""
import tracemalloc
from datetime import datetime, timedelta, timezone

import pytest
from pymongo import MongoClient, monitoring

from app.modules.hydro_archive import ffwc, gfs
from app.modules.hydro_archive.sinks import MongoSink
from tests.archive_mongo import uri
from tests.test_archive import NOW, fetcher, page

STATIONS = 120
DAYS = 1700                     # ~4.7 years x 120 stations = 204,000 readings (FFWC today: ~100 stations, 1 reading a day)


class Commands(monitoring.CommandListener):
    def __init__(self):
        self.seen = []

    def started(self, event):
        if event.command_name in ("find", "aggregate", "count", "distinct", "insert", "getMore"):
            self.seen.append((event.command_name, event.command.get(event.command_name), dict(event.command.get("filter", {})) if
                              event.command_name in ("find", "count") else event.command.get("query", event.command.get("pipeline"))))

    def succeeded(self, event):
        pass

    def failed(self, event):
        pass


def _obs(key, day: datetime, value, fetched):
    return {"_id": f"{key}|water_level|observed|{day:%Y%m%dT%H%MZ}|ffwc-public-table", "station_key": key, "variable": "water_level",
            "kind": "observed", "value": value, "value_raw": f"{value:.2f}", "unit": "mMSL", "observed_at": day, "fetched_at": fetched,
            "table_date": (day + timedelta(hours=6)).date().isoformat(), "station_name": key.split(":")[1], "river": "R", "basin": "B",
            "quality_flags": [], "_batch": "synthetic", "_batch_run": "synthetic#0"}


@pytest.fixture(scope="module")
def big():
    """One synthetic archive for the module: the page's three stations are included, with full history."""
    name = f"t7scale_{datetime.now():%H%M%S%f}"
    client = MongoClient(uri(), tz_aware=True)
    db = client[name]
    sink = MongoSink(uri(), name)
    sink.ensure_indexes()                                     # the administrator step
    end = datetime(2026, 1, 1, 0, tzinfo=timezone.utc)        # 06:00 Dhaka = 00:00 UTC
    keys = ["ffwc-name:alpha", "ffwc-name:beta", "ffwc-name:gamma"] + [f"ffwc-name:s{i:03d}" for i in range(STATIONS - 3)]
    batch = []
    for d in range(DAYS, 0, -1):                              # history up to and including 31-12-2025
        day = end - timedelta(days=d)
        for i, k in enumerate(keys):
            batch.append(_obs(k, day, 1.0 + (i % 7) + (d % 5) * 0.01, day + timedelta(hours=5)))
        if len(batch) >= 20000:
            db["archive_ffwc_observations"].insert_many(batch, ordered=False)
            batch = []
    if batch:
        db["archive_ffwc_observations"].insert_many(batch, ordered=False)
    # compact GFS history: 64 sites x 4 vintages a day x 200 days = 51,200 documents
    t0 = datetime(2025, 6, 1, tzinfo=timezone.utc)
    docs = []
    for v in range(800):
        fetched = t0 + timedelta(hours=6 * v, milliseconds=123)
        if v == 0:                                            # the template comes from the real compact() once
            template = gfs.compact([gfs.record("site00", fetched, fetched.replace(microsecond=0) + timedelta(hours=h), 0.1) for h in range(1, 97)])[0]
        times = [fetched.replace(microsecond=0) + timedelta(hours=h) for h in range(1, 97)]
        docs += [{**template, "_id": gfs.vintage_doc_id(f"site{s:02d}", fetched, times[0], 96), "site_id": f"site{s:02d}", "fetched_at": fetched,
                  "vintage_key": gfs.vintage_key(f"site{s:02d}", fetched), "valid_times": times, "_batch": "synthetic", "_batch_run": "synthetic#0"}
                 for s in range(64)]
        if len(docs) >= 6400:
            db["archive_gfs_vintage_docs"].insert_many(docs, ordered=False)
            docs = []
    if docs:
        db["archive_gfs_vintage_docs"].insert_many(docs, ordered=False)
    yield {"name": name, "db": db, "sink": sink, "records": db["archive_ffwc_observations"].estimated_document_count(),
           "gfs_docs": db["archive_gfs_vintage_docs"].estimated_document_count()}
    client.drop_database(name)


def watched(name):
    listener = Commands()
    return MongoSink(uri(), name, event_listeners=[listener]), listener


def full_scans(listener, collection):
    return [c for c in listener.seen if c[1] == collection and c[0] in ("find", "count") and not c[2]]


def test_the_synthetic_archive_is_large(big):
    assert big["records"] >= 200_000 and big["gfs_docs"] >= 50_000


def test_collect_sends_a_fixed_number_of_bounded_queries(big):
    sink, listener = watched(big["name"])
    r = ffwc.collect(fetcher(page()), sink, NOW)
    assert r["status"] == "ok" and r["new"] == 3                # 31-12 already in history; the three 01-01 readings are new
    assert full_scans(listener, "archive_ffwc_observations") == []
    reads = [c for c in listener.seen if c[1] == "archive_ffwc_observations" and c[0] in ("find", "aggregate", "distinct")]
    assert len(reads) <= 4                                      # recent context + 2 identity lookups (+ getMore never needed)


def test_query_count_does_not_grow_with_the_page_or_the_archive(big):
    sink, listener = watched(big["name"])
    rows = [("R", f"S{i:03d}", "9.00", ["1.00", "1.10"]) for i in range(117)]
    ffwc.collect(fetcher(page(rows=rows)), sink, NOW + timedelta(minutes=5))
    reads = [c for c in listener.seen if c[1] == "archive_ffwc_observations" and c[0] in ("find", "aggregate", "distinct")]
    assert len(reads) <= 4                                      # 234 readings, still a fixed number of queries: no N+1


def test_lookups_use_indexes_and_examine_only_what_the_page_needs(big):
    ids = [f"ffwc-name:s{i:03d}|water_level|observed|20251231T0000Z|ffwc-public-table" for i in range(100)]
    coll = big["db"]["archive_ffwc_observations"]
    for query in ({"_id": {"$in": ids}}, {"revises": {"$in": ids}},
                  {"observed_at": {"$gte": NOW - timedelta(days=10)}, "revises": {"$exists": False}}):
        plan = coll.find(query).explain()
        stats = plan["executionStats"]
        assert "IXSCAN" in str(plan["queryPlanner"]["winningPlan"]) and "COLLSCAN" not in str(plan["queryPlanner"]["winningPlan"])
        assert stats["totalDocsExamined"] <= 10 * STATIONS      # bounded by the page / window, not by 200,000
    distinct = big["db"].command({"explain": {"distinct": "archive_ffwc_observations", "key": "table_date", "query": {}}, "verbosity": "executionStats"})
    assert "DISTINCT_SCAN" in str(distinct["queryPlanner"]["winningPlan"])


def test_old_records_are_still_deduplicated(big):
    """Not a recent window: a page of a date years ago, supplied as a backfill, adds nothing that is archived."""
    sink, _ = watched(big["name"])
    old = datetime(2026, 1, 1, tzinfo=timezone.utc) - timedelta(days=DAYS - 3)
    d = (old + timedelta(hours=6)).date()
    cols = ((d - timedelta(days=1)).strftime("%d-%m"), d.strftime("%d-%m"))
    rows = [("R", "S010", "9.00", ["", ""])]
    existing = sink.find(ffwc.STREAM, {"station_key": "ffwc-name:s010", "table_date": {"$in": [(d - timedelta(days=1)).isoformat(), d.isoformat()]}})
    rows = [("R", "S010", "9.00", [x["value_raw"] for x in sorted(existing, key=lambda x: x["observed_at"])])]
    before = big["db"]["archive_ffwc_observations"].count_documents({})
    r = ffwc.backfill_snapshot(sink, page(table_date=d.strftime("%d-%m-%Y"), cols=cols, rows=rows).encode(),
                               old + timedelta(days=DAYS), "file://saved", "synthetic test")
    assert r["status"] == "ok" and (r["new"], r["revisions"]) == (0, 0)
    assert big["db"]["archive_ffwc_observations"].count_documents({}) == before


def test_status_report_never_reads_the_records(big):
    sink, listener = watched(big["name"])
    report = ffwc.status_report(sink, NOW, fallback_dir="/nonexistent")
    assert report["archived_records"] >= 200_000
    finds = [c for c in listener.seen if c[1] == "archive_ffwc_observations" and c[0] == "find"]
    assert finds == []                                          # counts, distinct and the log only


def test_gfs_collection_queries_only_its_own_vintages(big):
    sink, listener = watched(big["name"])
    fetched = datetime(2026, 1, 3, 6, 0, 0, 500000, tzinfo=timezone.utc)
    docs = [{"site_id": f"site{s:02d}", "fetched_at": fetched, "valid_time": fetched.replace(microsecond=0) + timedelta(hours=h), "precipitation_mm": 0.2}
            for s in range(64) for h in range(1, 97)]
    r = gfs.archive_vintages(docs, sink, NOW)
    assert r["new"] == 6144 and r["new_documents"] == 64
    assert full_scans(listener, "archive_gfs_vintage_docs") == []
    plan = big["db"]["archive_gfs_vintage_docs"].find({"vintage_key": {"$in": [gfs.vintage_key("site01", fetched)]}}).explain()
    assert "IXSCAN" in str(plan["queryPlanner"]["winningPlan"]) and plan["executionStats"]["totalDocsExamined"] <= 1
    series = gfs.load_series_as_of(sink, "site05", fetched + timedelta(hours=1))
    assert len(series) == 96


def test_the_new_path_uses_far_less_memory_than_the_old_full_read(big):
    sink = MongoSink(uri(), big["name"])
    tracemalloc.start()
    ffwc.collect(fetcher(page()), sink, NOW + timedelta(minutes=9))
    _, new_peak = tracemalloc.get_traced_memory()
    tracemalloc.stop()
    tracemalloc.start()
    sink.existing(ffwc.STREAM)                                  # what every run did before TASK 07
    _, old_peak = tracemalloc.get_traced_memory()
    tracemalloc.stop()
    assert new_peak * 20 < old_peak, (new_peak, old_peak)
