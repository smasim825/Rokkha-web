"""
Measure the two GFS vintage shapes on a DISPOSABLE local database (never Atlas): one record per site-hour (as built) versus one
document per site and vintage. Loads the local file archive, reports sizes, drops the scratch database.

    python scripts/archive/measure_storage_shapes.py [--archive-dir data/archive] [--uri mongodb://127.0.0.1:27018]
"""
import argparse
import json
import sys
import uuid
from pathlib import Path

from _common import DEFAULT_ARCHIVE  # noqa: E402

from app.modules.hydro_archive import gfs  # noqa: E402
from app.modules.hydro_archive.sinks import FileSink, MongoSink  # noqa: E402


def sizes(db, name):
    db.client.admin.command("fsync")                       # a checkpoint, so storageSize is not stale
    s = db.command("collstats", name)
    return {"documents": s["count"], "avg_document_bytes": round(s.get("avgObjSize", 0)), "data_bytes": s["size"], "storage_bytes_on_disk": s["storageSize"],
            "index_bytes": s["totalIndexSize"], "total_on_disk_bytes": s["storageSize"] + s["totalIndexSize"]}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--archive-dir", default=str(DEFAULT_ARCHIVE))
    ap.add_argument("--uri", default="mongodb://127.0.0.1:27018")
    args = ap.parse_args()
    if "mongodb.net" in args.uri or args.uri.startswith("mongodb+srv"):
        sys.exit("Refused: this measurement writes a scratch database; use a local server")
    flat = FileSink(Path(args.archive_dir)).read_all(gfs.STREAM)
    if not flat:
        sys.exit("no local GFS archive to measure")
    name = f"archive_measure_{uuid.uuid4().hex[:8]}"
    sink = MongoSink(args.uri, name)
    try:
        for r in flat:                                       # the file archive holds ISO text; the database holds real dates
            r.pop("_batch", None), r.pop("_batch_run", None)
            r["fetched_at"], r["valid_time"] = gfs.utc(gfs._t(r["fetched_at"])), gfs.utc(gfs._t(r["valid_time"]))
        for i in range(0, len(flat), 2000):
            sink.append("gfs_forecast_vintages", f"m{i}", flat[i:i + 2000])
        sink.ensure_indexes()
        docs = gfs.compact(flat)
        sink.append("gfs_vintage_docs", "m", docs)
        sink.ensure_indexes()
        days = (max(r["fetched_at"] for r in flat) - min(r["fetched_at"] for r in flat)).total_seconds() / 86400
        out = {"source_records": len(flat), "distinct_vintage_fetches": len({r["fetched_at"] for r in flat}), "span_days": round(days, 2),
               "flat_per_site_hour": sizes(sink.db, "archive_gfs_forecast_vintages"), "per_site_vintage": sizes(sink.db, "archive_gfs_vintage_docs"),
               "flat_batches": sizes(sink.db, "archive_gfs_forecast_vintages_batches"), "compact_batches": sizes(sink.db, "archive_gfs_vintage_docs_batches")}
        for k in ("flat_per_site_hour", "per_site_vintage"):
            # measured over the vintage days actually present (one fetch per site per day), 4 days here
            out[k]["per_day_bytes_data_plus_index"] = round((out[k]["data_bytes"] + out[k]["index_bytes"]) / 4)
            out[k]["per_year_gb_data_plus_index"] = round((out[k]["data_bytes"] + out[k]["index_bytes"]) / 4 * 365 / 1e9, 2)
            out[k]["per_year_gb_on_disk_compressed"] = round((out[k]["storage_bytes_on_disk"] + out[k]["index_bytes"]) / 4 * 365 / 1e9, 2)
        out["sites"] = len({r["site_id"] for r in flat})
        out["site_vintages"] = len({(r["site_id"], r["fetched_at"]) for r in flat})
        out["hours_per_site_vintage"] = round(len(flat) / out["site_vintages"], 1)
        out["largest_compact_document_bytes"] = max(len(__import__("bson").encode(d)) for d in docs)
        out["lossless"] = sorted(r["_id"] for r in gfs.expand(docs)) == sorted(r["_id"] for r in flat)
        print(json.dumps(out, indent=1))
    finally:
        sink.db.client.drop_database(name)


if __name__ == "__main__":
    main()
