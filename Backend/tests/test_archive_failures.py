"""
Collector failure handling (TASK 06, priority 2): raw page, observations, batch manifest, run log, and several at once.
A failure must stay visible, the first error must not be hidden by a later one, and earlier records must survive.
"""
import json
from datetime import datetime, timedelta, timezone

import pytest

from app.modules.hydro_archive import ffwc
from app.modules.hydro_archive.sinks import FallbackReporter, FileSink, PartialBatchError, batch_states
from tests.test_archive import NOW, fetcher, page
from tests.test_archive_recovery import any_sink, mongo_sink  # noqa: F401


class FaultySink:
    """Delegates to a real sink and fails chosen operations. `fail` maps an operation to an exception factory."""

    def __init__(self, inner, fail):
        self.inner, self.fail = inner, fail

    def append(self, stream, batch, records):
        key = "raw_append" if stream == "ffwc_raw" else "obs_append"
        mode = self.fail.get(key)
        if mode == "raise":
            raise OSError(f"{key} failed")
        written = self.inner.append(stream, batch, records)
        if mode == "manifest":                                           # the records ARE stored, the manifest is not
            raise PartialBatchError("manifest lost", written, "run-x")
        return written

    def log(self, stream, record):
        if self.fail.get("log"):
            raise OSError("log failed")
        return self.inner.log(stream, record)

    def __getattr__(self, name):
        return getattr(self.inner, name)


def seeded(sink):
    ffwc.collect(fetcher(page()), sink, NOW)
    return sorted(r["_id"] for r in sink.read_all(ffwc.STREAM))


NEXT = page(rows=[("Testriver", "Delta", "4.00", ["1.00", "1.10"])])


def fb(tmp_path):
    return FallbackReporter(tmp_path / "fallback")


def stages(result):
    return [e["stage"] for e in result["errors"]]


def test_raw_page_failure_is_visible_and_observations_are_still_stored(any_sink, tmp_path):
    before = seeded(any_sink)
    r = ffwc.collect(fetcher(NEXT), FaultySink(any_sink, {"raw_append": "raise"}), NOW + timedelta(days=1), fallback=fb(tmp_path))
    assert r["status"] == "storage_failed" and stages(r)[0] == "raw_store" and "raw_append failed" in r["error"]
    assert sorted(x["_id"] for x in any_sink.read_all(ffwc.STREAM))[: len(before)] != [] and len(any_sink.read_all(ffwc.STREAM)) == len(before) + 2
    again = ffwc.collect(fetcher(NEXT), any_sink, NOW + timedelta(days=1, hours=1), fallback=fb(tmp_path))
    assert again["status"] == "ok" and again["new"] == 0                 # observations already there; the missing raw page is stored now
    assert len(any_sink.read_all("ffwc_raw")) == 2


def test_observation_store_failure_is_storage_failed_and_nothing_is_lost(any_sink, tmp_path):
    before = seeded(any_sink)
    r = ffwc.collect(fetcher(NEXT), FaultySink(any_sink, {"obs_append": "raise"}), NOW + timedelta(days=1), fallback=fb(tmp_path))
    assert r["status"] == "storage_failed" and "observations_store" in stages(r)
    assert sorted(x["_id"] for x in any_sink.read_all(ffwc.STREAM)) == before
    assert any_sink.read_log(ffwc.LOG)[-1]["status"] == "storage_failed"
    assert ffwc.collect(fetcher(NEXT), any_sink, NOW + timedelta(days=1, hours=1), fallback=fb(tmp_path))["new"] == 2   # retry is safe


def test_manifest_failure_is_degraded_not_ok_and_data_is_kept(any_sink, tmp_path):
    seeded(any_sink)
    r = ffwc.collect(fetcher(NEXT), FaultySink(any_sink, {"obs_append": "manifest"}), NOW + timedelta(days=1), fallback=fb(tmp_path))
    assert r["status"] == "degraded" and "observations_manifest" in stages(r) and r["new"] == 2
    assert len(any_sink.read_all(ffwc.STREAM)) == 8
    assert ffwc.collect(fetcher(NEXT), any_sink, NOW + timedelta(days=1, hours=1), fallback=fb(tmp_path))["new"] == 0


def test_log_failure_never_returns_ok_and_goes_to_the_fallback(any_sink, tmp_path):
    seeded(any_sink)
    reporter = fb(tmp_path)
    r = ffwc.collect(fetcher(NEXT), FaultySink(any_sink, {"log": True}), NOW + timedelta(days=1), fallback=reporter)
    assert r["status"] == "degraded" and r["logged"] is False and stages(r) == ["log"]
    entry = reporter.read()[-1]
    assert entry["status"] == "ok" and "log failed" in entry["log_error"] and entry["url"] == ffwc.SOURCE_URL
    assert len(any_sink.read_all(ffwc.STREAM)) == 8                      # the data is stored


def test_source_failure_plus_log_failure_keeps_the_original_error_first(any_sink, tmp_path):
    seeded(any_sink)
    reporter = fb(tmp_path)

    def down(url):
        raise ConnectionError("source down")

    r = ffwc.collect(down, FaultySink(any_sink, {"log": True}), NOW + timedelta(days=1), fallback=reporter)
    assert r["status"] == "failed" and stages(r) == ["fetch", "log"]
    assert r["error"].startswith("ConnectionError: source down")
    assert "source down" in json.dumps(reporter.read()[-1])


def test_all_storage_and_log_failures_in_one_run(any_sink, tmp_path):
    before = seeded(any_sink)
    r = ffwc.collect(fetcher(NEXT), FaultySink(any_sink, {"raw_append": "raise", "obs_append": "raise", "log": True}), NOW + timedelta(days=1), fallback=fb(tmp_path))
    assert r["status"] == "storage_failed" and stages(r) == ["raw_store", "observations_store", "log"]
    assert r["error"] == r["errors"][0]["error"]                         # the first error is the headline
    assert sorted(x["_id"] for x in any_sink.read_all(ffwc.STREAM)) == before
    assert len(fb(tmp_path).read()) == 1


def test_fallback_that_cannot_write_goes_to_stderr_and_never_raises(tmp_path, capsys):
    blocked = tmp_path / "blocked"
    blocked.write_text("a file where a directory is needed")
    sink = FaultySink(FileSink(tmp_path / "s"), {"log": True})
    r = ffwc.collect(fetcher(page()), sink, NOW, fallback=FallbackReporter(blocked / "sub"))
    assert r["status"] == "degraded" and r["errors"][-1]["fallback"] == "stderr"
    assert "ARCHIVE-FALLBACK" in capsys.readouterr().err


def test_real_manifest_write_failure_on_the_file_sink(tmp_path, monkeypatch):
    sink = FileSink(tmp_path)
    original = FileSink._event

    def flaky(self, stream, e):
        if e["state"] == "completed":
            raise OSError("disk full while writing the manifest")
        return original(self, stream, e)

    monkeypatch.setattr(FileSink, "_event", flaky)
    r = ffwc.collect(fetcher(page()), sink, NOW, fallback=fb(tmp_path))
    monkeypatch.undo()
    assert r["status"] == "degraded" and "observations_manifest" in stages(r)
    assert len(sink.read_all(ffwc.STREAM)) == 6                          # records durable
    later = datetime.now(timezone.utc) + timedelta(hours=2)             # events carry the real clock: look from 2 h later
    states = {s["state"] for s in batch_states(sink.batch_events(ffwc.STREAM), now=later).values()}
    assert "completed" not in states and "recovery_required" in states    # never marked complete without its manifest


def test_status_report_shows_degraded_runs_and_fallback_entries(any_sink, tmp_path):
    reporter = fb(tmp_path)
    ffwc.collect(fetcher(page()), FaultySink(any_sink, {"log": True}), NOW, fallback=reporter)
    ffwc.collect(fetcher(page()), any_sink, NOW + timedelta(hours=1), fallback=reporter)
    report = ffwc.status_report(any_sink, NOW + timedelta(hours=2), fallback_dir=tmp_path / "fallback")
    assert report["fallback_failures"] == 1 and report["consecutive_failures"] == 0


def test_failures_do_not_raise_out_of_the_collector(any_sink, tmp_path):
    seeded(any_sink)
    for fail in ({"raw_append": "raise"}, {"obs_append": "raise"}, {"obs_append": "manifest"}, {"log": True}, {"raw_append": "raise", "obs_append": "raise", "log": True}):
        ffwc.collect(fetcher(NEXT), FaultySink(any_sink, fail), NOW + timedelta(days=2), fallback=fb(tmp_path))      # must not raise
