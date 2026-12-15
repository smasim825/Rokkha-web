"""
Storage shape assessment (TASK 06, priority 4): one document per site and forecast vintage versus one record per site-hour.
Disposable data only. Nothing is migrated anywhere real.
"""
from datetime import datetime, timedelta, timezone
from pathlib import Path

import bson
import pytest

from app.modules.hydro_archive import gfs
from app.modules.hydro_archive.sinks import FileSink, MongoSink
from tests.archive_mongo import uri
from tests.test_archive_recovery import mongo_sink  # noqa: F401

T0 = datetime(2026, 1, 1, 6, 0, tzinfo=timezone.utc)
REAL = Path(__file__).resolve().parent.parent / "data" / "archive"


def hourly(site="d1", fetched=T0, hours=range(-3, 93), mm=lambda h: float(h % 5), run="run1"):
    return [gfs.record(site, fetched, fetched.replace(minute=0) + timedelta(hours=h), mm(h), {"lat": 1.0, "lon": 2.0}, run) for h in hours]


def test_compact_is_lossless_for_the_fields_that_matter():
    flat = hourly() + hourly("d2", T0 + timedelta(days=1), mm=lambda h: None if h == 5 else 0.0)
    docs = gfs.compact(flat)
    assert len(docs) == 2
    back = gfs.expand(docs)
    key = lambda r: r["_id"]
    for a, b in zip(sorted(flat, key=key), sorted(back, key=key)):
        for f in ("_id", "site_id", "fetched_at", "valid_time", "lead_hours", "precipitation_mm", "missing", "before_fetch", "model_run_time", "issue_time_basis", "grid_location", "source_run_id"):
            assert a[f] == b[f], f


def test_missing_stays_missing_in_the_compact_shape():
    docs = gfs.compact(hourly(mm=lambda h: None))
    assert all(v is None for v in docs[0]["precipitation_mm"])
    assert all(r["missing"] and r["precipitation_mm"] is None for r in gfs.expand(docs))


def test_a_vintage_that_arrives_in_two_parts_is_not_lost():
    part1, part2 = hourly(hours=range(-3, 40)), hourly(hours=range(40, 93))
    d1, d2 = gfs.compact(part1), gfs.compact(part2)
    assert d1[0]["_id"] != d2[0]["_id"]                                   # same site and fetch, different hours: different documents
    assert sorted(r["_id"] for r in gfs.expand(d1 + d2)) == sorted(r["_id"] for r in part1 + part2)
    assert len(gfs.series_as_of_compact(d1 + d2, "d1", T0 + timedelta(hours=1))) > 50


def test_as_of_rule_is_the_same_in_both_shapes():
    flat = hourly(mm=lambda h: 1.0) + hourly(fetched=T0 + timedelta(days=1), mm=lambda h: 9.0)
    docs = gfs.compact(flat)
    for issue in (T0 - timedelta(hours=1), T0 + timedelta(hours=3), T0 + timedelta(days=2)):
        assert gfs.series_as_of_compact(docs, "d1", issue) == gfs.build_series_as_of(flat, "d1", issue)
    assert gfs.series_as_of_compact(docs, "d1", T0 - timedelta(hours=1)) == {}          # nothing before the first fetch
    assert set(gfs.series_as_of_compact(docs, "d1", T0 + timedelta(hours=3)).values()) <= {0.0, 1.0, 2.0, 3.0, 4.0}


def test_document_size_has_a_huge_margin_under_the_16_mb_limit():
    doc = gfs.compact(hourly(hours=range(-3, 93)))[0]                    # a 96 hour vintage
    assert len(bson.encode(doc)) < 5_000
    longest = gfs.compact(hourly(hours=range(0, 384)))[0]                # even a 16-day horizon
    assert len(bson.encode(longest)) < 20_000


def test_compact_shape_is_much_smaller_than_the_hourly_shape(mongo_sink):
    flat = [r for s in range(6) for r in hourly(f"d{s}", T0, mm=lambda h: 0.4)]
    mongo_sink.append("gfs_forecast_vintages", "b", flat)
    mongo_sink.append("gfs_vintage_docs", "b", gfs.compact(flat))
    mongo_sink.ensure_indexes(["gfs_vintage_docs", "gfs_forecast_vintages"])
    mongo_sink.db.client.admin.command("fsync")
    a = mongo_sink.db.command("collstats", "archive_gfs_forecast_vintages")
    b = mongo_sink.db.command("collstats", "archive_gfs_vintage_docs")
    assert b["size"] * 10 < a["size"]                                    # at least 10x less data
    assert b["count"] == 6 and a["count"] == 6 * 96


def test_migration_roundtrip_on_a_disposable_database(mongo_sink):
    """flat -> compact -> expand reproduces every hourly record id; the source collection is left as it was."""
    flat = [r for s in range(4) for r in hourly(f"d{s}", T0)] + hourly("d0", T0 + timedelta(days=1))
    mongo_sink.append("gfs_forecast_vintages", "b", flat)
    before = mongo_sink.db["archive_gfs_forecast_vintages"].count_documents({})
    stored = mongo_sink.read_all("gfs_forecast_vintages")
    mongo_sink.append("gfs_vintage_docs", "migrated", gfs.compact(stored))
    again = mongo_sink.append("gfs_vintage_docs", "migrated-again", gfs.compact(stored))           # idempotent
    assert again == 0
    back = gfs.expand(mongo_sink.read_all("gfs_vintage_docs"))
    assert sorted(r["_id"] for r in back) == sorted(r["_id"] for r in stored)
    assert mongo_sink.db["archive_gfs_forecast_vintages"].count_documents({}) == before


def test_expected_queries_use_the_indexes(mongo_sink):
    mongo_sink.append("gfs_vintage_docs", "b", gfs.compact([r for s in range(5) for d in range(3) for r in hourly(f"d{s}", T0 + timedelta(days=d))]))
    mongo_sink.ensure_indexes(["gfs_vintage_docs", "gfs_forecast_vintages"])
    coll = mongo_sink.db["archive_gfs_vintage_docs"]

    def plan(query, sort=None):
        cursor = coll.find(query)
        if sort:
            cursor = cursor.sort(sort)
        return str(cursor.explain()["queryPlanner"]["winningPlan"])

    assert "IXSCAN" in plan({"site_id": "d1", "fetched_at": {"$lte": T0 + timedelta(days=1)}}, [("fetched_at", -1)])     # newest vintage as of T
    assert "IXSCAN" in plan({"fetched_at": {"$gte": T0}})                                                               # all sites on a date
    assert "IXSCAN" in plan({"_batch_run": "x"})                                                                        # manifest verification
    newest = coll.find({"site_id": "d1", "fetched_at": {"$lte": T0 + timedelta(days=1, hours=2)}}).sort("fetched_at", -1).limit(1)
    assert next(newest)["fetched_at"] == T0 + timedelta(days=1)


def test_two_collectors_inserting_the_same_vintage_documents_do_not_duplicate(mongo_sink):
    docs = gfs.compact(hourly("d1") + hourly("d2"))
    other = MongoSink(uri(), mongo_sink.db.name)
    assert mongo_sink.append("gfs_vintage_docs", "a", docs) + other.append("gfs_vintage_docs", "b", docs) == 2
    assert len(mongo_sink.read_all("gfs_vintage_docs")) == 2


@pytest.mark.skipif(not (REAL / "gfs_forecast_vintages").exists(), reason="no local GFS archive on this machine")
def test_real_local_archive_converts_losslessly():
    flat = FileSink(REAL).read_all(gfs.STREAM)
    docs = gfs.compact(flat)
    assert len(flat) == 24_576 and len(docs) == 256 and {len(d["valid_times"]) for d in docs} == {96}
    assert sorted(r["_id"] for r in gfs.expand(docs)) == sorted(r["_id"] for r in flat)


def test_ffwc_history_queries_use_the_indexes(mongo_sink):
    from app.modules.hydro_archive import ffwc
    from tests.test_archive import NOW, fetcher, page
    from tests.test_archive_identity import with_alpha
    ffwc.collect(fetcher(page()), mongo_sink, NOW)
    ffwc.collect(fetcher(with_alpha("9.99")), mongo_sink, NOW + timedelta(days=1))
    mongo_sink.ensure_indexes(["ffwc_observations"])
    coll = mongo_sink.db["archive_ffwc_observations"]
    for query in ({"station_key": "ffwc-name:alpha", "observed_at": {"$gte": NOW - timedelta(days=5)}},   # one station's series
                  {"table_date": "2026-01-01"},                                                         # one day's table
                  {"revises": {"$exists": True}},                                                       # every revision
                  {"revises": "x"},                                                                     # revisions of one observation
                  {"_batch_run": "x"}):                                                                 # records of one run
        assert "IXSCAN" in str(coll.find(query).explain()["queryPlanner"]["winningPlan"]), query
    series = list(coll.find({"station_key": "ffwc-name:alpha"}).sort("observed_at", 1))
    assert [r["value_raw"] for r in series if "revises" not in r] == ["7.25", "7.40"]
