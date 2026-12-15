"""
Historical archive: FFWC daily snapshots and GFS forecast vintages (append-only).

HTML is a hand-made TEST FIXTURE in the shape of the public FFWC table, not real data. No network, no live database.
"""

import json
from datetime import datetime, timedelta, timezone

import pytest

from app.modules.hydro_archive import ffwc, gfs
from app.modules.hydro_archive.sinks import FileSink, MongoSink, SinkRefused

NOW = datetime(2026, 1, 2, 4, 0, tzinfo=timezone.utc)


def page(table_date="01-01-2026", cols=("31-12", "01-01"), rows=None, unit=True):
    rows = rows or [("Testriver", "Alpha", "10.50", ["7.25", "7.40"]), ("Testriver", "Beta", "5.00", ["0.00", "-0.20"]),
                    ("Other", "Gamma", "3.00", ["-", "2.10"])]
    body = "".join(f"<tr><td>{r}</td><td>{s}</td><td>{d}</td>" + "".join(f"<td>{v}</td>" for v in vs) + "</tr>" for r, s, d, vs in rows)
    head = "".join(f"<td>{c}</td>" for c in cols)
    unit_text = "WL - Observe <i>(mMSL)</i>" if unit else "WL - Observe"
    return (f"<h3>TABLE OF OBSERVED WATER LEVELS : {table_date}</h3><table><thead><tr><td colspan='3'> </td><td colspan='2'>{unit_text}</td></tr>"
            f"<tr><td>River Name</td><td>Station</td><td>Danger Level</td>{head}</tr></thead>"
            f"<tr><td colspan='-33'>Test Basin</td></tr>{body}</table>")


def fetcher(html, status=200):
    return lambda url: (status, html.encode() if isinstance(html, str) else html)


def boom(url):
    raise ConnectionError("no route")


@pytest.fixture
def sink(tmp_path):
    return FileSink(tmp_path)


def batch_files(sink, stream):
    return sorted((sink.root / stream / "batches").glob("*.ndjson"))


# ---------- FFWC ----------

def test_collects_readings_with_flags_and_both_times(sink):
    r = ffwc.collect(fetcher(page()), sink, NOW)
    assert r["status"] == "ok" and r["new"] == 6
    rows = {(x["station_name"], x["value_raw"]): x for x in sink.read_all(ffwc.STREAM)}
    zero = rows[("Beta", "0.00")]
    assert zero["value"] is None and "SUSPECT_ZERO" in zero["quality_flags"]      # a suspect zero is never a value
    assert rows[("Alpha", "7.40")]["value"] == 7.4 and rows[("Alpha", "7.40")]["danger_level_mmsl"] == 10.5
    missing = rows[("Gamma", "-")]
    assert missing["value"] is None
    assert rows[("Alpha", "7.40")]["observed_at"] != rows[("Alpha", "7.40")]["fetched_at"]   # source time vs collection time
    assert all(x["unit"] == "mMSL" and x["kind"] == "observed" for x in rows.values())


def test_repeat_run_adds_nothing_and_never_rewrites(sink):
    ffwc.collect(fetcher(page()), sink, NOW)
    files = batch_files(sink, ffwc.STREAM)
    before = {f: f.read_bytes() for f in files}
    again = ffwc.collect(fetcher(page()), sink, NOW + timedelta(hours=3))
    assert again["status"] == "ok" and again["new"] == 0 and again["revisions"] == 0
    assert batch_files(sink, ffwc.STREAM) == files and all(f.read_bytes() == b for f, b in before.items())


def test_changed_source_text_is_a_revision_not_an_overwrite(sink):
    ffwc.collect(fetcher(page()), sink, NOW)
    changed = page(rows=[("Testriver", "Alpha", "10.50", ["7.25", "7.55"]), ("Testriver", "Beta", "5.00", ["0.00", "-0.20"]),
                         ("Other", "Gamma", "3.00", ["-", "2.10"])])
    r = ffwc.collect(fetcher(changed), sink, NOW + timedelta(hours=5))
    assert r["revisions"] == 1
    rec = [x for x in sink.read_all(ffwc.STREAM) if x["station_name"] == "Alpha"]
    originals = [x for x in rec if "revises" not in x]
    assert {x["value_raw"] for x in originals} == {"7.25", "7.40"}                  # the first text is still there
    rev = [x for x in rec if "revises" in x][0]
    assert rev["previous_value_raw"] == "7.40" and rev["value_raw"] == "7.55"


@pytest.mark.parametrize("fetch", [boom, fetcher("x", 503), fetcher("", 200), fetcher("<html>nothing</html>"), fetcher(b"\xff\xfe\x00")])
def test_failures_are_logged_and_leave_the_archive_untouched(sink, fetch):
    ffwc.collect(fetcher(page()), sink, NOW)
    before = {f: f.read_bytes() for f in batch_files(sink, ffwc.STREAM)}
    result = ffwc.collect(fetch, sink, NOW + timedelta(days=1))                      # never raises
    assert result["status"] in ("failed", "unparsed") and result["new"] == 0
    assert {f: f.read_bytes() for f in batch_files(sink, ffwc.STREAM)} == before
    assert sink.read_log(ffwc.LOG)[-1]["status"] == result["status"]
    report = ffwc.status_report(sink, NOW + timedelta(days=1))
    assert report["consecutive_failures"] == 1 and report["archived_records"] == 6


def test_page_without_unit_is_rejected_not_archived(sink):
    r = ffwc.collect(fetcher(page(unit=False)), sink, NOW)
    assert r["status"] == "unparsed" and "UNIT_NOT_STATED" in r["error"]
    assert ffwc.STREAM not in {p.name for p in sink.root.iterdir()} or not sink.read_all(ffwc.STREAM)


def codes(html, now=NOW, **kw):
    parsed = ffwc.S.parse_ffwc_water_level_table(html, "observed")
    return {i["code"] for i in ffwc.check_snapshot(html, parsed, now, **kw)["issues"]}


def test_quality_checks():
    assert codes(page()) == set()
    assert "DATE_IN_FUTURE" in codes(page(table_date="20-01-2026"))
    assert "SOURCE_STALE" in codes(page(), now=NOW + timedelta(days=10))
    assert "COLUMN_DATES_UNEXPECTED" in codes(page(cols=("20-12", "21-12")))
    # TASK 07: a name collision is a WARNING (rows kept apart, page archived), no longer an error that blocks the page.
    assert "STATION_NAME_COLLISION" in codes(page(rows=[("R", "Same", "1.00", ["1.00", "1.10"]), ("R", "Same", "1.00", ["1.00", "1.10"])]))
    assert "VALUE_IMPLAUSIBLE" in codes(page(rows=[("R", "High", "1.00", ["1.00", "900.00"])]))
    assert "VALUE_UNPARSEABLE" in codes(page(rows=[("R", "Odd", "1.00", ["1.00", "abc"])]))
    assert "MOSTLY_ZERO" in codes(page(rows=[("R", f"S{i}", "1.00", ["0.00", "0.00"]) for i in range(5)]))
    assert "VALUE_JUMP" in codes(page(), previous={"alpha": 2.0})
    assert {"STATION_NEW", "STATION_MISSING_NOW"} <= codes(page(), previous_names={"alpha", "beta", "old-station"})


def test_status_report_freshness_and_gaps(sink):
    ffwc.collect(fetcher(page()), sink, NOW)
    ffwc.collect(fetcher(page(table_date="04-01-2026", cols=("03-01", "04-01"))), sink, NOW + timedelta(days=3))
    r = ffwc.status_report(sink, NOW + timedelta(days=3))
    assert r["freshness"] == "fresh" and r["missing_table_dates"] == ["2026-01-02", "2026-01-03"]
    assert ffwc.status_report(sink, NOW + timedelta(days=30))["freshness"] == "stale"
    assert ffwc.status_report(FileSink(sink.root / "empty"))["freshness"] == "missing"


def test_observations_are_physical_not_modelled(sink):
    ffwc.collect(fetcher(page()), sink, NOW)
    assert {r["record_class"] for r in sink.read_all(ffwc.STREAM)} == {"physical_gauge"}
    assert all(r["official_station_id"] is None for r in sink.read_all(ffwc.STREAM))     # no invented IDs
    assert not any("glofas" in json.dumps(r).lower() for r in sink.read_all(ffwc.STREAM))


def test_raw_page_kept_once_per_content(sink):
    ffwc.collect(fetcher(page()), sink, NOW)
    ffwc.collect(fetcher(page()), sink, NOW + timedelta(hours=1))
    assert len(sink.read_all("ffwc_raw")) == 1


# ---------- sinks ----------

def test_same_batch_name_never_replaces_an_existing_batch_file(sink):
    assert sink.append("s", "b1", [{"_id": "1"}]) == 1
    first = (sink.root / "s" / "batches" / "b1.ndjson").read_bytes()
    assert sink.append("s", "b1", [{"_id": "2"}]) == 1                 # different record, same name: next file name
    assert (sink.root / "s" / "batches" / "b1.ndjson").read_bytes() == first
    assert sorted(r["_id"] for r in sink.read_all("s")) == ["1", "2"]
    assert sink.append("s", "b1", [{"_id": "1"}, {"_id": "2"}]) == 0     # nothing new: nothing written
    assert not list((sink.root / "s" / "batches").glob(".*.tmp"))


def test_mongo_sink_refuses_atlas_and_protected_database():
    with pytest.raises(SinkRefused):
        MongoSink("mongodb+srv://u:p@cluster.mongodb.net/", "x")
    with pytest.raises(SinkRefused):
        MongoSink("mongodb://localhost:27017", "hydro_check")


# ---------- GFS ----------

T0 = datetime(2026, 1, 1, 6, 0, tzinfo=timezone.utc)


def docs(fetched, hours, mm=1.0, site="d1"):
    return [{"site_id": site, "fetched_at": fetched, "valid_time": fetched.replace(minute=0) + timedelta(hours=h), "precipitation_mm": mm,
             "grid_location": {"lat": 1, "lon": 2}} for h in hours]


def test_gfs_records_keep_lead_and_do_not_claim_a_run_time():
    r = gfs.record("d1", T0 + timedelta(minutes=20), T0 + timedelta(hours=5), 2.0)
    assert r["lead_hours"] == pytest.approx(4 + 40 / 60) and r["model_run_time"] is None and not r["before_fetch"]
    assert gfs.record("d1", T0, T0 - timedelta(hours=2), 0.0)["before_fetch"]
    assert gfs.record("d1", T0, T0 + timedelta(hours=1), None)["missing"]               # missing is not zero


def test_gfs_naive_database_times_are_utc():
    r = gfs.record("d1", datetime(2026, 1, 1, 6), datetime(2026, 1, 1, 9), 1.0)
    assert r["fetched_at"].utcoffset() == timedelta(0) and r["lead_hours"] == 3


def test_gfs_archive_is_idempotent_and_keeps_every_vintage(sink):
    d = docs(T0, range(-2, 5)) + docs(T0 + timedelta(days=1), range(-2, 5), mm=9.0)
    first = gfs.archive_vintages(d, sink, NOW)
    assert first["new"] == 14 and first["vintages_added"] == 2
    second = gfs.archive_vintages(d, sink, NOW)
    assert second["new"] == 0 and second["already_archived"] == 14
    # a later fetch for the same valid hour is a different record: nothing is replaced
    assert len({r["_id"] for r in gfs.all_hours(sink)}) == 14
    assert gfs.coverage(gfs.all_hours(sink))["records_before_fetch"] == 6


def test_gfs_series_as_of_never_uses_a_later_vintage(sink):
    gfs.archive_vintages(docs(T0, range(1, 6), 1.0) + docs(T0 + timedelta(days=1), range(1, 6), 9.0), sink, NOW)
    archive = gfs.all_hours(sink)
    early = gfs.build_series_as_of(archive, "d1", T0 + timedelta(hours=3))
    assert early and set(early.values()) == {1.0}
    assert gfs.build_series_as_of(archive, "d1", T0 - timedelta(hours=1)) == {}          # nothing was available yet
    late = gfs.build_series_as_of(archive, "d1", T0 + timedelta(days=2))
    assert set(late.values()) == {9.0}


def test_gfs_series_excludes_hours_before_the_fetch(sink):
    gfs.archive_vintages(docs(T0, range(-3, 3)), sink, NOW)
    series = gfs.build_series_as_of(gfs.all_hours(sink), "d1", T0 + timedelta(hours=1))
    assert all(t > T0 for t in series) and len(series) == 2
