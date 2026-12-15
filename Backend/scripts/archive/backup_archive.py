"""
Back up the archive_* collections of one database to a folder (plain NDJSON + checksums). Read-only on the database.

    python scripts/archive/backup_archive.py --uri mongodb://... --database NAME --out /path/new_backup_folder

The folder must not exist. The URI is read from the environment variable named by --uri-env (default ARCHIVE_BACKUP_URI)
if --uri is not given, so it never has to appear on a command line. Nothing is printed that contains a URI.
"""
import argparse
import json
import os
import sys
from pathlib import Path

from _common import BACKEND  # noqa: E402,F401

from app.modules.hydro_archive import backup as B  # noqa: E402


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--uri")
    ap.add_argument("--uri-env", default="ARCHIVE_BACKUP_URI")
    ap.add_argument("--database", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--allow-remote", action="store_true")
    args = ap.parse_args()
    uri = args.uri or os.environ.get(args.uri_env)
    if not uri:
        sys.exit(f"give --uri or set {args.uri_env}")
    if ("mongodb.net" in uri or uri.startswith("mongodb+srv")) and not args.allow_remote:
        sys.exit("Refused: remote MongoDB needs --allow-remote (the owner's decision)")
    from pymongo import MongoClient
    manifest = B.backup(MongoClient(uri, serverSelectionTimeoutMS=8000, tz_aware=True)[args.database], Path(args.out))
    print(json.dumps({"backup": args.out, "collections": {k: v["records"] for k, v in manifest["collections"].items()}}))


if __name__ == "__main__":
    main()
