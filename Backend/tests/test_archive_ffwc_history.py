"""
TASK 07, priorities 3-5: FFWC station identity, missing days and backfill, complete observed revision history.
Both sinks. Hand-made pages in the shape of the public table (tests/test_archive.page). No network.
"""
from datetime import datetime, timedelta, timezone

import pytest

from app.modules.hydro_archive import ffwc
from tests.test_archive import NOW, fetcher, page
from tests.test_archive_recovery import any_sink, mongo_sink  # noqa: F401  (fixtures)

OTHER = [("Testriver", "Beta", "5.00", ["4.00", "4.10"]), ("Other", "Gamma", "3.00", ["2.00", "2.10"])]


def alpha_page(value, beta="4.10"):
    return page(rows=[("Testriver", "Alpha", "10.50", ["7.25", value]), ("Testriver", "Beta", "5.00", ["4.00", beta]), OTHER[1]])


def run(sink, html, hours=0):
    return ffwc.collect(fetcher(html), sink, NOW + timedelta(hours=hours))


def alpha_obs(sink):
    return next(r["_id"] for r in sink.read_all(ffwc.STREAM) if r["station_name"] == "Alpha" and r["value_raw"] == "7.40" and "revises" not in r)


def states(sink, obs=None):
    return [h["value_raw"] for h in ffwc.revision_history(sink, obs or alpha_obs(sink))]


# ---------- revision history ----------

def test_initial_changed_and_reverted_readings_are_three_events(any_sink):
    for h, v in ((0, "7.40"), (2, "7.90"), (4, "7.40")):          # 100 -> 120 -> 100
        run(any_sink, alpha_page(v), h)
    assert states(any_sink) == ["7.40", "7.90", "7.40"]


def test_a_long_flip_flop_keeps_every_observed_state(any_sink):
    for h, v in enumerate(["7.40", "7.90", "7.40", "7.90", "7.40"]):
        run(any_sink, alpha_page(v), h)
    history = ffwc.revision_history(any_sink, alpha_obs(any_sink))
    assert [x["value_raw"] for x in history] == ["7.40", "7.90", "7.40", "7.90", "7.40"]
    assert len({x["_id"] for x in history}) == 5
    for a, b in zip(history, history[1:]):                        # a chain: each event names the one before
        assert b["previous_event_id"] == a["_id"]


def test_repeated_unchanged_snapshot_adds_nothing(any_sink):
    run(any_sink, alpha_page("7.40"))
    for h in range(1, 6):
        r = run(any_sink, alpha_page("7.40"), h)
        assert (r["new"], r["revisions"]) == (0, 0)
    assert len(any_sink.read_all("ffwc_raw")) == 1


def test_same_revision_retrieved_repeatedly_is_stored_once(any_sink):
    run(any_sink, alpha_page("7.40"))
    results = [run(any_sink, alpha_page("7.90"), h) for h in range(1, 5)]
    assert [r["revisions"] for r in results] == [1, 0, 0, 0]
    assert states(any_sink) == ["7.40", "7.90"]


def test_distinct_pages_with_the_same_reading_add_no_state_for_that_station(any_sink):
    run(any_sink, alpha_page("7.40", beta="4.10"))
    r = run(any_sink, alpha_page("7.40", beta="4.55"), 2)         # another station changed: a different page
    assert r["revisions"] == 1                                     # Beta's change only
    assert states(any_sink) == ["7.40"]
    raws = any_sink.read_all("ffwc_raw")
    assert len(raws) == 2                                          # both source snapshots are kept as evidence


def test_first_observed_time_is_kept_and_no_source_revision_time_is_invented(any_sink):
    run(any_sink, alpha_page("7.40"))
    run(any_sink, alpha_page("7.90"), 3)
    run(any_sink, alpha_page("7.90"), 9)                           # seen again later: the first-observed time does not move
    rev = next(r for r in any_sink.read_all(ffwc.STREAM) if r.get("revises") and r["station_name"] == "Alpha")
    assert ffwc._time(rev["fetched_at"]) == NOW + timedelta(hours=3) and ffwc._time(rev["first_observed_at"]) == NOW + timedelta(hours=3)
    assert rev["source_revision_time"] is None and "does not publish" in rev["revision_time_basis"]
    assert rev["snapshot_sha256"] in {r["_id"] for r in any_sink.read_all("ffwc_raw")}   # traceable to the page


def test_different_stations_with_identical_readings_stay_separate(any_sink):
    run(any_sink, page(rows=[("R", "North", "9.00", ["5.00", "5.00"]), ("R", "South", "9.00", ["5.00", "5.00"])]))
    run(any_sink, page(rows=[("R", "North", "9.00", ["5.00", "6.00"]), ("R", "South", "9.00", ["5.00", "6.00"])]), 2)
    revs = [r for r in any_sink.read_all(ffwc.STREAM) if r.get("revises")]
    assert len(revs) == 2 and len({r["revises"] for r in revs}) == 2


def test_two_collectors_reading_the_same_changed_page_store_one_event(mongo_sink):
    import threading

    from app.modules.hydro_archive.sinks import MongoSink
    from tests.archive_mongo import uri
    run(mongo_sink, alpha_page("7.40"))
    barrier = threading.Barrier(3)

    def go(h):
        sink = MongoSink(uri(), mongo_sink.db.name)
        barrier.wait()
        run(sink, alpha_page("7.90"), h)

    threads = [threading.Thread(target=go, args=(h,)) for h in (1, 1, 1)]
    [t.start() for t in threads]
    [t.join() for t in threads]
    assert states(mongo_sink) == ["7.40", "7.90"]


# ---------- interruption and replay ----------

class DiesOnObservations:
    """Stores the raw page, then dies before the readings: what a killed collector leaves behind."""

    def __init__(self, inner):
        self.inner = inner

    def append(self, stream, batch, records):
        if stream == ffwc.STREAM:
            raise ConnectionError("lost")
        return self.inner.append(stream, batch, records)

    def __getattr__(self, name):
        return getattr(self.inner, name)


def test_an_interrupted_run_does_not_lose_a_revision_that_was_later_undone(any_sink):
    run(any_sink, alpha_page("7.40"))
    r = ffwc.collect(fetcher(alpha_page("7.90")), DiesOnObservations(any_sink), NOW + timedelta(hours=2))
    assert r["status"] == "storage_failed"
    run(any_sink, alpha_page("7.40"), 4)                           # the source went back before the next run
    assert states(any_sink) == ["7.40"]                            # the change is not in the readings yet...
    replay = ffwc.replay_raw_pages(any_sink)
    assert replay["revisions"] == 2 and replay["pages_missing"] == []
    assert states(any_sink) == ["7.40", "7.90", "7.40"]           # ...but it is recovered from the stored page
    assert ffwc.replay_raw_pages(any_sink)["revisions"] == 0       # idempotent


def test_replay_after_an_interrupted_first_run_recovers_the_readings(any_sink):
    ffwc.collect(fetcher(alpha_page("7.40")), DiesOnObservations(any_sink), NOW)
    assert any_sink.read_all(ffwc.STREAM) == []
    assert ffwc.replay_raw_pages(any_sink)["new"] == 6
    assert ffwc.replay_raw_pages(any_sink)["new"] == 0


# ---------- station identity ----------

def test_a_renamed_station_is_a_new_unverified_series_and_a_candidate_never_a_merge(any_sink):
    d1 = page(rows=[("Testriver", "Alpha", "10.50", ["7.25", "7.40"])] + OTHER)
    d2 = page(table_date="02-01-2026", cols=("01-01", "02-01"), rows=[("Testriver", "Alpha Ghat", "10.50", ["7.40", "7.55"])] + OTHER)
    run(any_sink, d1)
    run(any_sink, d2, 24)
    keys = {r["station_key"] for r in any_sink.read_all(ffwc.STREAM) if r["station_name"].startswith("Alpha")}
    assert keys == {"ffwc-name:alpha", "ffwc-name:alpha-ghat"}
    report = ffwc.identity_report(any_sink)
    assert report["verified_links"] == 0
    assert {"from": "ffwc-name:alpha", "to": "ffwc-name:alpha-ghat"} in [{k: c[k] for k in ("from", "to")} for c in report["rename_candidates"]]
    assert all(c["status"] == "candidate_unverified" for c in report["rename_candidates"])


def test_identical_looking_rows_are_kept_apart_and_marked(any_sink):
    r = run(any_sink, page(rows=[("R", "Same", "1.00", ["1.00", "1.10"]), ("R", "Same", "1.00", ["2.00", "2.10"])] + OTHER))
    assert r["status"] == "ok" and r["new"] == 8
    same = [x for x in any_sink.read_all(ffwc.STREAM) if x["station_name"] == "Same"]
    assert {x["identity_status"] for x in same} == {"indistinguishable_rows_unresolved"}
    assert len({x["station_key"] for x in same}) == 2 and sorted(x["value_raw"] for x in same) == ["1.00", "1.10", "2.00", "2.10"]
    assert r["errors"] == [] and ffwc.identity_report(any_sink)["unresolved"]


def test_a_collision_key_is_stable_from_day_to_day(any_sink):
    rows = lambda a, b: [("R", "Chak-Rahimpur", "1.00", a), ("R2", "Chak Rahimpur", "1.00", b)] + OTHER
    run(any_sink, page(rows=rows(["1.00", "1.10"], ["2.00", "2.10"])))
    run(any_sink, page(table_date="02-01-2026", cols=("01-01", "02-01"), rows=rows(["1.10", "1.20"], ["2.10", "2.20"])), 24)
    chak = [x for x in any_sink.read_all(ffwc.STREAM) if x["station_name"].startswith("Chak")]
    assert len({x["station_key"] for x in chak}) == 2 and len(chak) == 6


# ---------- missing days, gaps, backfill ----------

def test_missing_days_are_detected_and_classified(any_sink):
    run(any_sink, page())                                          # covers 31-12 and 01-01
    now = NOW + timedelta(days=5)                                  # 07-01 in Dhaka
    g = ffwc.gap_report(any_sink, now)
    assert g["missing"] == ["2026-01-02", "2026-01-03", "2026-01-04", "2026-01-05", "2026-01-06", "2026-01-07"]
    assert g["recoverable_from_live_page"] == ["2026-01-06", "2026-01-07"]
    assert g["unrecoverable_from_live_page"] == ["2026-01-02", "2026-01-03", "2026-01-04", "2026-01-05"]


def test_unrecoverable_gaps_are_recorded_once_and_kept(any_sink):
    run(any_sink, page())
    now = NOW + timedelta(days=5)
    first = ffwc.record_gaps(any_sink, now)
    assert first["gap_records_added"] == 4
    assert ffwc.record_gaps(any_sink, now + timedelta(hours=1))["gap_records_added"] == 0
    gaps = any_sink.read_all("ffwc_gaps")
    assert all(g["status"] == "unrecoverable_from_live_page" and "never estimated" in g["recovery"] for g in gaps)


def test_backfill_from_a_saved_page_fills_a_gap_without_touching_history(any_sink):
    run(any_sink, page())
    run(any_sink, page(table_date="05-01-2026", cols=("04-01", "05-01")), 24 * 3)
    before = {r["_id"]: r for r in any_sink.read_all(ffwc.STREAM)}
    saved = page(table_date="03-01-2026", cols=("02-01", "03-01")).encode()
    retrieved = NOW + timedelta(days=4)
    r = ffwc.backfill_snapshot(any_sink, saved, retrieved, "file://operator-saved/ffwc-2026-01-03.html", "operator saved copy (test)")
    assert r["status"] == "ok" and r["new"] == 6
    after = {r["_id"]: r for r in any_sink.read_all(ffwc.STREAM)}
    assert all(after[i] == before[i] for i in before)              # nothing existing changed
    added = [after[i] for i in after if i not in before]
    assert {x["table_date"] for x in added} == {"2026-01-03"}
    assert all(ffwc._time(x["fetched_at"]) == retrieved for x in added)              # retrieval time, separate...
    assert all(ffwc._time(x["observed_at"]).date().isoformat() in ("2026-01-02", "2026-01-03") for x in added)   # ...from source time
    g = ffwc.gap_report(any_sink, retrieved)
    assert "2026-01-02" not in g["missing"] and "2026-01-03" not in g["missing"]           # the gap is filled
    assert g["unrecoverable_from_live_page"] == [] and g["recoverable_from_live_page"] == ["2026-01-06"]   # today: still on the live page
    again = ffwc.backfill_snapshot(any_sink, saved, retrieved + timedelta(hours=1), "file://x", "repeat")
    assert (again["new"], again["revisions"]) == (0, 0)
    raw = [x for x in any_sink.read_all("ffwc_raw") if x.get("mode") == "backfill"]
    assert len(raw) == 1 and raw[0]["provenance"] == "operator saved copy (test)"


def test_backfill_of_an_older_page_never_rewrites_a_later_state(any_sink):
    run(any_sink, alpha_page("7.40"))
    run(any_sink, alpha_page("7.90"), 5)
    # an operator supplies a copy saved between the two runs, showing the original value: nothing new to add
    r = ffwc.backfill_snapshot(any_sink, alpha_page("7.40").encode(), NOW + timedelta(hours=2), "file://saved", "test")
    assert (r["new"], r["revisions"]) == (0, 0)
    assert states(any_sink) == ["7.40", "7.90"]


def test_status_report_is_bounded_and_distinguishes_recent_from_total(any_sink):
    run(any_sink, page())
    run(any_sink, page(table_date="05-01-2026", cols=("04-01", "05-01")), 24 * 3)
    r = ffwc.status_report(any_sink, NOW + timedelta(days=3), fallback_dir="/nonexistent")
    assert r["archived_records"] == 12 and r["archived_records_basis"].startswith("total")
    assert r["records_last_7_days"] == 12
    far = ffwc.status_report(any_sink, NOW + timedelta(days=60), fallback_dir="/nonexistent")
    assert far["archived_records"] == 12 and far["records_last_7_days"] == 0
    assert r["consecutive_failures_counted_over"] == 2
