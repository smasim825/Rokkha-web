"""
Measure how the archive's per-run queries scale with archive size (TASK 07). DISPOSABLE LOCAL DATABASE ONLY.

For each size it builds a synthetic FFWC archive (N readings over ~100 stations), then measures:
  new path   one collection run (bounded lookups): wall time, commands sent, documents examined, peak Python memory
  old path   the pre-TASK 07 full read (`existing()`): wall time and peak Python memory
and drops the database afterwards.

    MEASURE_URI=mongodb://127.0.0.1:PORT python scripts/archive/measure_query_scaling.py --sizes 10000 100000 1000000

Refuses Atlas / remote hosts. Prints one JSON line per size.
"""

import argparse
import json
import os
import sys
import time
import tracemalloc
from datetime import datetime, timedelta, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from pymongo import MongoClient, monitoring  # noqa: E402

from app.modules.hydro_archive import ffwc  # noqa: E402
from app.modules.hydro_archive.sinks import MongoSink  # noqa: E402

STATIONS = 100


class Counter(monitoring.CommandListener):
    def __init__(self):
        self.n = 0

    def started(self, e):
        if e.command_name in ("find", "aggregate", "count", "distinct", "getMore") and str(e.command.get(e.command_name, "")).startswith("archive_ffwc_observations"):
            self.n += 1

    def succeeded(self, e):
        pass

    def failed(self, e):
        pass


def page(day):
    d = (day + timedelta(hours=6)).date()
    rows = "".join(f"<tr><td>R</td><td>S{i:03d}</td><td>9.00</td><td>1.00</td><td>1.10</td></tr>" for i in range(STATIONS))
    return (f"<h3>TABLE OF OBSERVED WATER LEVELS : {d:%d-%m-%Y}</h3><table><thead><tr><td colspan='3'> </td><td colspan='2'>WL - Observe <i>(mMSL)</i></td></tr>"
            f"<tr><td>River Name</td><td>Station</td><td>Danger Level</td><td>{d - timedelta(days=1):%d-%m}</td><td>{d:%d-%m}</td></tr></thead>"
            f"<tr><td colspan='-33'>Test Basin</td></tr>{rows}</table>").encode()


def build(db, n, end):
    batch, made, d = [], 0, 1
    while made < n:
        day = end - timedelta(days=d)
        for i in range(STATIONS):
            k = f"ffwc-name:s{i:03d}"
            batch.append({"_id": f"{k}|water_level|observed|{day:%Y%m%dT%H%MZ}|ffwc-public-table", "station_key": k, "value": 1.0,
                          "value_raw": "1.00", "observed_at": day, "fetched_at": day + timedelta(hours=5),
                          "table_date": (day + timedelta(hours=6)).date().isoformat(), "station_name": f"S{i:03d}", "_batch_run": "synthetic#0"})
            made += 1
        d += 1
        if len(batch) >= 50000:
            db["archive_ffwc_observations"].insert_many(batch, ordered=False)
            batch = []
    if batch:
        db["archive_ffwc_observations"].insert_many(batch, ordered=False)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--sizes", type=int, nargs="+", default=[10000, 100000])
    ap.add_argument("--old-memory-up-to", type=int, default=200000, help="tracemalloc the old full read only up to this size (slow)")
    args = ap.parse_args()
    uri = os.environ.get("MEASURE_URI", "")
    if not uri.startswith("mongodb://127.0.0.1") and not uri.startswith("mongodb://localhost"):
        sys.exit("MEASURE_URI must be a local disposable server")
    end = datetime(2026, 1, 1, tzinfo=timezone.utc)
    for n in args.sizes:
        name = f"measure_scaling_{n}"
        client = MongoClient(uri, tz_aware=True)
        client.drop_database(name)
        db = client[name]
        MongoSink(uri, name).ensure_indexes()
        t = time.perf_counter()
        build(db, n, end)
        built = time.perf_counter() - t
        counter = Counter()
        sink = MongoSink(uri, name, event_listeners=[counter])
        runs = []
        for k in range(3):
            body = page(end + timedelta(days=k))
            t = time.perf_counter()
            r = ffwc.collect(lambda url, b=body: (200, b), sink, end + timedelta(days=k, hours=5))
            runs.append(time.perf_counter() - t)
            assert r["status"] == "ok", r
        commands_per_run = counter.n / 3
        ids = [f"ffwc-name:s{i:03d}|water_level|observed|{end - timedelta(days=1):%Y%m%dT%H%MZ}|ffwc-public-table" for i in range(STATIONS)]
        examined = db["archive_ffwc_observations"].find({"_id": {"$in": ids}}).explain()["executionStats"]["totalDocsExamined"]
        tracemalloc.start()
        ffwc.collect(lambda url: (200, page(end + timedelta(days=3))), MongoSink(uri, name), end + timedelta(days=3, hours=5))
        new_peak = tracemalloc.get_traced_memory()[1]
        tracemalloc.stop()
        t = time.perf_counter()
        old = MongoSink(uri, name).existing(ffwc.STREAM)
        old_time = time.perf_counter() - t
        del old
        old_peak = None
        if n <= args.old_memory_up_to:
            tracemalloc.start()
            MongoSink(uri, name).existing(ffwc.STREAM)
            old_peak = tracemalloc.get_traced_memory()[1]
            tracemalloc.stop()
        status_t = time.perf_counter()
        ffwc.status_report(MongoSink(uri, name), end + timedelta(days=4), fallback_dir="/nonexistent")
        status_time = time.perf_counter() - status_t
        print(json.dumps({"records": db["archive_ffwc_observations"].estimated_document_count(), "build_s": round(built, 1),
                          "new_run_s_median": round(sorted(runs)[1], 3), "new_commands_per_run": commands_per_run,
                          "id_lookup_docs_examined": examined, "new_peak_mb": round(new_peak / 1e6, 2),
                          "old_full_read_s": round(old_time, 2), "old_peak_mb": round(old_peak / 1e6, 1) if old_peak else None,
                          "status_report_s": round(status_time, 3)}), flush=True)
        client.drop_database(name)


if __name__ == "__main__":
    main()
