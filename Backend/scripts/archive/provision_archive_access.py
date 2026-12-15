"""
ADMIN step (run once by a database administrator, never by the collector): create the narrow roles and users for the archive.

    python scripts/archive/provision_archive_access.py --admin-uri-env ADMIN_URI --archive-db rokkha_archive \
        --source-db climate_shield [--source-collection rain_forecast_hourly]

Passwords come from the environment (ARCHIVE_WRITER_PASSWORD, ARCHIVE_READER_PASSWORD) and are never printed.

What it creates (all in the `admin` database; privileges are scoped to the named collections):
  role  archive_writer_role   find + insert on archive_<stream>, archive_<stream>_batches, archive_<stream>_log, archive_restore_state
                              (no update, remove, createIndex, dropCollection, createCollection, or any other collection)
  role  archive_source_reader find on <source-db>.<source-collection> only
  user  archive_writer        archive_writer_role
  user  archive_source_reader archive_source_reader
  role  archive_backup_reader_role  (TASK 07, only if ARCHIVE_BACKUP_PASSWORD is set) find + listCollections + listIndexes
                              on the archive database: what backup_archive.py needs, read-only
  user  archive_backup_reader archive_backup_reader_role
It also creates the archive collections and read indexes as the administrator, so the runtime account needs neither
createCollection nor createIndex.
"""
import argparse
import os
import sys

from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from app.modules.hydro_archive.backup import STREAMS  # noqa: E402


def archive_collections() -> list[str]:
    out = []
    for s in STREAMS + ["ffwc_fetch", "gfs_archive", "gfs_noaa_archive"]:
        out += [f"archive_{s}", f"archive_{s}_batches", f"archive_{s}_log"]
    return sorted(set(out)) + ["archive_restore_state"]


def provision(client, archive_db: str, source_db: str, source_collection: str, writer_password: str, reader_password: str,
              backup_password: str | None = None):
    from app.modules.hydro_archive.sinks import MongoSink
    admin = client["admin"]
    privileges = [{"resource": {"db": archive_db, "collection": c}, "actions": ["find", "insert"]} for c in archive_collections()]
    roles = [("archive_writer_role", privileges),
             ("archive_source_reader_role", [{"resource": {"db": source_db, "collection": source_collection}, "actions": ["find"]}])]
    if backup_password:
        # TASK 07: backups need to list collections and indexes, which the insert-only writer cannot. A separate READ-ONLY
        # account on the archive database only: find, listCollections, listIndexes. No insert, no update, no delete.
        roles.append(("archive_backup_reader_role", [{"resource": {"db": archive_db, "collection": ""}, "actions": ["find", "listCollections", "listIndexes"]}]))
    for name, privs in roles:
        try:
            admin.command("createRole", name, privileges=privs, roles=[])
        except Exception as error:
            if "already exists" not in str(error):
                raise
            admin.command("updateRole", name, privileges=privs, roles=[])
    users = [("archive_writer", "archive_writer_role", writer_password), ("archive_source_reader", "archive_source_reader_role", reader_password)]
    if backup_password:
        users.append(("archive_backup_reader", "archive_backup_reader_role", backup_password))
    for user, role, password in users:
        try:
            admin.command("createUser", user, pwd=password, roles=[{"role": role, "db": "admin"}])
        except Exception as error:
            if "already exists" not in str(error):
                raise
            admin.command("updateUser", user, pwd=password, roles=[{"role": role, "db": "admin"}])
    target = client[archive_db]
    existing = set(target.list_collection_names())
    for c in archive_collections():
        if c not in existing:
            target.create_collection(c)
    sink = MongoSink.__new__(MongoSink)
    sink.db = target
    sink.ensure_indexes()


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--admin-uri-env", default="ADMIN_URI")
    ap.add_argument("--archive-db", required=True)
    ap.add_argument("--source-db", required=True)
    ap.add_argument("--source-collection", default="rain_forecast_hourly")
    args = ap.parse_args()
    uri = os.environ.get(args.admin_uri_env)
    w, r = os.environ.get("ARCHIVE_WRITER_PASSWORD"), os.environ.get("ARCHIVE_READER_PASSWORD")
    if not (uri and w and r):
        sys.exit(f"set {args.admin_uri_env}, ARCHIVE_WRITER_PASSWORD and ARCHIVE_READER_PASSWORD")
    if "mongodb.net" in uri or uri.startswith("mongodb+srv"):
        sys.exit("Refused here: provisioning a remote cluster is the owner's decision and is done by the owner, not by this script run by an assistant")
    from pymongo import MongoClient
    provision(MongoClient(uri), args.archive_db, args.source_db, args.source_collection, w, r, os.environ.get("ARCHIVE_BACKUP_PASSWORD"))
    print("roles and users created or updated; no secret printed")


if __name__ == "__main__":
    main()
