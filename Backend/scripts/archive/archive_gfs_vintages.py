"""
Copy the GFS rain-forecast vintages held by the app (rain_forecast_hourly) into the append-only archive.

The app keeps only the last 3 days of forecast fetches; this copies them before they are pruned. READS the source
database (find only) and writes only to the archive sink. Run it at least every 2 days to lose nothing.

    python scripts/archive/archive_gfs_vintages.py --env /path/to/Backend/.env

Not scheduled by anything: see data/archive/README.md. The source database is never modified.
"""

import argparse
import json
import sys

from _common import add_sink_arguments, make_sink, read_env, uri_from  # noqa: E402

from app.modules.hydro_archive import gfs  # noqa: E402


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    add_sink_arguments(parser)
    parser.add_argument("--env", help="env file with MONGODB_URI and MONGODB_DATABASE of the SOURCE (read only)")
    parser.add_argument("--source-uri")
    parser.add_argument("--source-uri-env", help="NAME of an environment variable holding the read-only source URI")
    parser.add_argument("--source-database")
    parser.add_argument("--shape", choices=["compact", "flat"], default="compact",
                        help="compact (default since TASK 07): one document per site and vintage; flat: one per site-hour (rollback)")
    args = parser.parse_args()
    uri, database = uri_from(args, "source_uri", "source_uri_env"), args.source_database
    if args.env:
        env = read_env(args.env)
        uri, database = env["MONGODB_URI"], env["MONGODB_DATABASE"]
    if not uri or not database:
        sys.exit("give --env, or --source-uri and --source-database")
    from pymongo import MongoClient
    sink = make_sink(args)
    try:
        docs = list(MongoClient(uri, serverSelectionTimeoutMS=10000, tz_aware=True)[database]["rain_forecast_hourly"].find({}))
    except Exception as error:
        from app.modules.hydro_archive.sinks import FallbackReporter, safe_log
        safe_log(sink, gfs.LOG, {"status": "failed", "error": f"{type(error).__name__}"}, FallbackReporter(sink.fallback_dir()))
        sys.exit("could not read the source database (nothing archived, nothing changed)")
    result = gfs.archive_vintages(docs, sink, shape=args.shape)
    print(json.dumps(result))
    sys.exit(0 if result["status"] == "ok" else 1)


if __name__ == "__main__":
    main()
