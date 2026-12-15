"""
FFWC observation and revision identity (TASK 06, priority 1). Both sinks. Hand-made fixtures, isolated storage.

Observation identity = station + source time (the page column). Revision identity = observation + exact source text.
Neither contains a collection time or a random part.
"""
import json
from datetime import timedelta

import pytest

from app.modules.hydro_archive import ffwc
from app.modules.hydro_archive.sinks import FileSink
from tests.test_archive import NOW, fetcher, page
from tests.test_archive_recovery import any_sink, mongo_sink  # noqa: F401  (fixtures)


def alpha(sink):
    return sorted((r for r in sink.read_all(ffwc.STREAM) if r["station_name"] == "Alpha"), key=lambda r: (r["observed_at"], r["_id"]))


def with_alpha(text):
    return page(rows=[("Testriver", "Alpha", "10.50", ["7.25", text]), ("Testriver", "Beta", "5.00", ["0.00", "-0.20"]), ("Other", "Gamma", "3.00", ["-", "2.10"])])


def run(sink, html, hours=0):
    return ffwc.collect(fetcher(html), sink, NOW + timedelta(hours=hours))


def test_first_collection_inserts_each_observation_once(any_sink):
    r = run(any_sink, page())
    assert r["status"] == "ok" and r["new"] == 6 and r["revisions"] == 0
    assert len(ids := [x["_id"] for x in any_sink.read_all(ffwc.STREAM)]) == len(set(ids)) == 6


def test_repeat_inserts_nothing(any_sink):
    run(any_sink, page())
    again = run(any_sink, page(), 3)
    assert (again["new"], again["revisions"]) == (0, 0)


def test_genuine_revision_is_preserved_and_repeats_are_not_stored_again(any_sink):
    run(any_sink, page())
    for hours in (2, 3, 4):                                            # the same revised text seen on three more runs
        r = run(any_sink, with_alpha("9.99"), hours)
    assert r["revisions"] == 0
    texts = sorted(x["value_raw"] for x in alpha(any_sink))
    assert texts == ["7.25", "7.40", "9.99"]                           # original, original of the other column, one revision


def test_original_and_revision_stay_independently_identifiable(any_sink):
    run(any_sink, page())
    run(any_sink, with_alpha("9.99"), 5)
    rows = alpha(any_sink)
    original = next(x for x in rows if x["value_raw"] == "7.40")
    revision = next(x for x in rows if x["value_raw"] == "9.99")
    assert revision["revises"] == original["_id"] and revision["previous_value_raw"] == "7.40"
    # TASK 07: the identity is the TRANSITION (from the previous observed state, to this text)
    assert revision["_id"] == ffwc.transition_id(original["_id"], original["_id"], "9.99") != original["_id"]
    assert revision["previous_event_id"] == original["_id"] and revision["source_revision_time"] is None
    assert original["value"] == 7.4 and "revises" not in original            # the original is untouched
    assert "REVISED_SOURCE_VALUE" in revision["quality_flags"]
    assert revision["observed_at"] == original["observed_at"] and revision["fetched_at"] > original["fetched_at"]   # source time kept, collection time differs


def test_a_second_genuine_revision_is_also_kept(any_sink):
    run(any_sink, page())
    run(any_sink, with_alpha("9.99"), 5)
    run(any_sink, with_alpha("8.88"), 30)
    assert sorted(x["value_raw"] for x in alpha(any_sink)) == ["7.25", "7.40", "8.88", "9.99"]
    third = [x for x in alpha(any_sink) if x["value_raw"] == "8.88"][0]
    assert third["previous_value_raw"] == "9.99"


def test_return_to_an_earlier_text_is_a_third_observed_state(any_sink):
    """TASK 07 (reverses the TASK 06 limit): A -> B -> A is three observed states, each with its first-observed time."""
    run(any_sink, page())
    run(any_sink, with_alpha("9.99"), 5)
    run(any_sink, page(), 30)
    obs = next(x for x in alpha(any_sink) if x["value_raw"] == "7.40" and "revises" not in x)["_id"]
    history = ffwc.revision_history(any_sink, obs)
    assert [h["value_raw"] for h in history] == ["7.40", "9.99", "7.40"]
    assert history[2]["previous_event_id"] == history[1]["_id"] and history[1]["previous_event_id"] == history[0]["_id"]
    assert len({h["_id"] for h in history}) == 3
    assert len(any_sink.read_all("ffwc_raw")) == 2                    # the two distinct page versions are kept


def test_different_observation_dates_do_not_collide(any_sink):
    row = lambda v: [("Testriver", "Alpha", "10.50", v)]
    run(any_sink, page(table_date="01-01-2026", cols=("31-12", "01-01"), rows=row(["7.25", "7.40"])))
    run(any_sink, page(table_date="02-01-2026", cols=("01-01", "02-01"), rows=row(["7.40", "7.55"])), 24)   # the page rolls: 01-01 is seen again, 02-01 is new
    rows = any_sink.read_all(ffwc.STREAM)
    alpha_rows = [r for r in rows if r["station_name"] == "Alpha"]
    assert len({r["observed_at"] for r in alpha_rows}) == 3 and len({r["_id"] for r in alpha_rows}) == 3


def test_different_stations_do_not_collide(any_sink):
    run(any_sink, page(rows=[("R", "North Gate", "1.00", ["1.00", "1.10"]), ("R", "South Gate", "1.00", ["1.00", "1.10"])]))
    rows = any_sink.read_all(ffwc.STREAM)
    assert len({r["_id"] for r in rows}) == 4


def test_revision_keeps_suspect_flags_and_never_becomes_zero(any_sink):
    run(any_sink, with_alpha("-"))
    run(any_sink, with_alpha("0.00"), 5)
    rows = alpha(any_sink)
    revision = next(x for x in rows if x.get("revises"))
    assert revision["value"] is None and "SUSPECT_ZERO" in revision["quality_flags"] and "REVISED_SOURCE_VALUE" in revision["quality_flags"]


def test_stations_whose_names_collapse_to_one_key_are_kept_apart_and_do_not_block_the_page(any_sink):
    """TASK 07 (reverses TASK 06): the page is archived; the colliding rows get separate unresolved keys; never merged."""
    r = run(any_sink, page(rows=[("R", "Chak-Rahimpur", "1.00", ["1.00", "1.10"]), ("R", "Chak Rahimpur", "1.00", ["2.00", "2.10"]),
                                 ("R", "Other", "1.00", ["3.00", "3.10"])]))
    assert r["status"] == "ok" and r["new"] == 6
    rows = any_sink.read_all(ffwc.STREAM)
    chak = [x for x in rows if x["station_name"].startswith("Chak")]
    assert len({x["station_key"] for x in chak}) == 2 and all(x["identity_status"] == "name_collision_unresolved" for x in chak)
    assert {x["station_name"] for x in chak} == {"Chak-Rahimpur", "Chak Rahimpur"}           # exact names kept
    assert next(x for x in rows if x["station_name"] == "Other")["identity_status"] == "name_only_unverified"
    assert all(x["official_station_id"] is None for x in rows)                              # no invented id


def test_ids_are_deterministic_across_independent_archives(tmp_path):
    a, b = FileSink(tmp_path / "a"), FileSink(tmp_path / "b")
    run(a, page(), 0)
    run(b, page(), 17)                                                # other collection time, same source
    run(a, with_alpha("9.99"), 5)
    run(b, with_alpha("9.99"), 40)
    assert sorted(r["_id"] for r in a.read_all(ffwc.STREAM)) == sorted(r["_id"] for r in b.read_all(ffwc.STREAM))
    assert not any(str(r["_id"]).endswith(r["fetched_at"][:10]) for r in a.read_all(ffwc.STREAM))   # no collection date in an id


def test_restarting_with_a_new_sink_object_creates_no_duplicates(tmp_path, mongo_sink):
    from app.modules.hydro_archive.sinks import MongoSink
    from tests.archive_mongo import uri
    for make in (lambda: FileSink(tmp_path), lambda: MongoSink(uri(), mongo_sink.db.name)):
        run(make(), page())
        run(make(), with_alpha("9.99"), 3)
        run(make(), with_alpha("9.99"), 6)                            # a fresh process each time
    assert len(FileSink(tmp_path).read_all(ffwc.STREAM)) == 7
    assert len(mongo_sink.read_all(ffwc.STREAM)) == 7


def test_both_sinks_give_the_same_records(tmp_path, mongo_sink):
    for sink in (FileSink(tmp_path), mongo_sink):
        run(sink, page())
        run(sink, with_alpha("9.99"), 5)
    strip = lambda rows: sorted((r["_id"], r["value_raw"], r.get("revises"), tuple(r["quality_flags"])) for r in rows)
    assert strip(FileSink(tmp_path).read_all(ffwc.STREAM)) == strip(mongo_sink.read_all(ffwc.STREAM))


def test_legacy_timestamped_revision_ids_are_still_understood():
    """Revisions written by the TASK 04 code (`..|rev|<time>`) count as known texts, so they are not duplicated."""
    original = {"_id": "k|1", "value_raw": "1.00", "fetched_at": "2026-01-01T00:00:00+00:00"}
    legacy = {"_id": "k|1|rev|20260102T000000Z", "revises": "k|1", "value_raw": "2.00", "fetched_at": "2026-01-02T00:00:00+00:00"}
    existing = {r["_id"]: json.dumps(r) for r in (original, legacy)}
    again = {"_id": "k|1", "value_raw": "2.00", "quality_flags": [], "fetched_at": "2026-01-03T00:00:00+00:00"}
    assert ffwc.split_new_and_revisions([again], existing) == ([], [])
