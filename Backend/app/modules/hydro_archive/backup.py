"""
Backup and restore of the archive collections of ONE database, to plain files, with verification.

CONSISTENCY WITHOUT A SNAPSHOT. Collectors write records first and the `completed` batch event last. Records are never
deleted. So if the backup copies, per stream, FIRST the batch events and THEN the records, every `completed` event in the
backup has its records in the backup too (they existed before the event did, and the records copy happens later).
The reverse order can capture a `completed` event without its records; it exists only so a test can demonstrate that
(`order="records_first"`). What the safe order can contain: records of a batch whose events were not yet written
(harmless; `records_without_manifest` reports them).

A backup is written into a temporary folder and renamed last, with a `BACKUP_COMPLETE` marker; every file has a sha256 and
a record count in `BACKUP_MANIFEST.json`. Restore verifies all of that BEFORE touching the target, refuses any target that
already holds a collection, inserts records first and the batch events last (so an interrupted restore never shows a
completed batch without its records), and marks its own progress in `archive_restore_state`.
"""

import hashlib
import json
import os
import shutil
from datetime import datetime, timezone
from pathlib import Path

from bson import json_util

from app.modules.hydro_archive.sinks import PROTECTED_DATABASES, MongoSink, SinkRefused, batch_states, verify_manifests

STREAMS = ["ffwc_observations", "ffwc_raw", "gfs_forecast_vintages", "gfs_vintage_docs", "gfs_noaa_runs", "ffwc_gaps"]
FORMAT = 1
JSON = json_util.JSONOptions(tz_aware=True, tzinfo=timezone.utc)      # dates come back timezone-aware, like the database client returns them


class BackupError(Exception):
    pass


def _sha(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def _dump(collection, path: Path) -> dict:
    ids = []
    with open(path, "w", encoding="utf-8") as f:
        for doc in collection.find({}).sort("_id", 1):
            f.write(json_util.dumps(doc, sort_keys=True) + "\n")
            ids.append(str(doc["_id"]))
        f.flush()
        os.fsync(f.fileno())
    return {"records": len(ids), "ids_sha256": hashlib.sha256("\n".join(ids).encode()).hexdigest(), "file_sha256": _sha(path)}


def _collections(db) -> list[str]:
    return sorted(n for n in db.list_collection_names() if n.startswith("archive_") and n != "archive_restore_state")


def _kind(name: str) -> int:
    return 0 if name.endswith("_batches") else 1 if name.endswith("_log") else 2      # events, logs, records


def backup(db, out_dir: Path, order: str = "events_first", between=None) -> dict:
    """Copy every archive_* collection. `between(name)` is a test hook called after each collection is copied."""
    if order not in ("events_first", "records_first"):
        raise ValueError("order")
    out_dir = Path(out_dir)
    if out_dir.exists():
        raise BackupError(f"{out_dir} already exists: a backup is never written over another one")
    work = out_dir.with_name(out_dir.name + ".partial")
    if work.exists():
        shutil.rmtree(work)
    work.mkdir(parents=True)
    started = datetime.now(timezone.utc)
    files, indexes = {}, {}
    names = sorted(_collections(db), key=lambda n: ((_kind(n) if order == "events_first" else 2 - _kind(n)), n))
    for name in names:
        files[name] = {"file": f"{name}.ndjson", **_dump(db[name], work / f"{name}.ndjson")}
        indexes[name] = [{"key": list(i["key"].items()), "name": i["name"], "unique": bool(i.get("unique"))}
                         for i in db[name].list_indexes() if i["name"] != "_id_"]
        if between:
            between(name)
    manifest = {"format": FORMAT, "database": db.name, "order": order, "started_at": started.isoformat(),
                "finished_at": datetime.now(timezone.utc).isoformat(), "collections": files, "indexes": indexes}
    (work / "BACKUP_MANIFEST.json").write_text(json.dumps(manifest, indent=1))
    (work / "BACKUP_COMPLETE").write_text("complete\n")
    os.rename(work, out_dir)
    return manifest


def check_backup(folder: Path) -> dict:
    """Verify a backup folder without touching any database. Raises BackupError with the first problem."""
    folder = Path(folder)
    if not folder.is_dir():
        raise BackupError("backup folder is missing")
    if not (folder / "BACKUP_COMPLETE").exists():
        raise BackupError("backup is incomplete (no BACKUP_COMPLETE marker)")
    try:
        manifest = json.loads((folder / "BACKUP_MANIFEST.json").read_text())
    except Exception as error:
        raise BackupError(f"manifest unreadable: {error}")
    if manifest.get("format") != FORMAT:
        raise BackupError("unknown backup format")
    for meta in manifest["collections"].values():
        path = folder / meta["file"]
        if not path.exists():
            raise BackupError(f"{meta['file']} is missing")
        if _sha(path) != meta["file_sha256"]:
            raise BackupError(f"{meta['file']} does not match its checksum")
        if len(path.read_text(encoding="utf-8").splitlines()) != meta["records"]:
            raise BackupError(f"{meta['file']} does not hold {meta['records']} records")
    return manifest


def _target(uri: str, database: str, allow_remote: bool):
    if database in PROTECTED_DATABASES:
        raise SinkRefused(f"protected database {database!r}")
    if ("mongodb.net" in uri or uri.startswith("mongodb+srv")) and not allow_remote:
        raise SinkRefused("remote MongoDB needs allow_remote: the owner's decision")
    from pymongo import MongoClient
    return MongoClient(uri, serverSelectionTimeoutMS=8000, tz_aware=True)[database]


def restore(folder: Path, uri: str, database: str, allow_remote: bool = False, fail_after: int | None = None) -> dict:
    """Restore into an EMPTY database. `fail_after` is a test hook that interrupts after that many records."""
    manifest = check_backup(folder)                                      # nothing is touched before this passes
    db = _target(uri, database, allow_remote)
    existing = db.list_collection_names()
    if existing:
        raise BackupError(f"target database already holds {len(existing)} collection(s): restore only into an empty database")
    state = db["archive_restore_state"]
    state.insert_one({"_id": "started", "at": datetime.now(timezone.utc), "backup_started_at": manifest["started_at"], "source_database": manifest["database"]})
    restored = 0
    # records first, then logs, then batch events: the reverse of the backup order
    for name in sorted(manifest["collections"], key=lambda n: (2 - _kind(n), n)):
        # TASK 07 (found by the activation rehearsal): an EMPTY collection (provisioned by the administrator, no record
        # yet) must exist after a restore too; inserting zero records does not create it.
        if name not in db.list_collection_names():
            db.create_collection(name)
        batch = []
        with open(Path(folder) / manifest["collections"][name]["file"], encoding="utf-8") as f:
            for line in f:
                batch.append(json_util.loads(line, json_options=JSON))
                if len(batch) >= 1000:
                    db[name].insert_many(batch)
                    restored += len(batch)
                    batch = []
                    if fail_after is not None and restored >= fail_after:
                        raise BackupError("restore interrupted (test hook)")
        if batch:
            db[name].insert_many(batch)
            restored += len(batch)
            if fail_after is not None and restored >= fail_after:
                raise BackupError("restore interrupted (test hook)")
        for ix in manifest["indexes"].get(name, []):
            db[name].create_index([tuple(k) for k in ix["key"]], name=ix["name"], unique=ix["unique"])
    state.insert_one({"_id": "completed", "at": datetime.now(timezone.utc), "records": restored})
    return {"restored_records": restored, "collections": len(manifest["collections"])}


def _sink_for(db) -> MongoSink:
    sink = MongoSink.__new__(MongoSink)
    sink.db = db
    return sink


def revision_links(sink, stream: str) -> list[dict]:
    rows = sink.read_all(stream)
    ids = {r["_id"] for r in rows}
    return [{"check": "revision_link", "stream": stream, "_id": r["_id"]} for r in rows if r.get("revises") and r["revises"] not in ids]


def records_without_manifest(sink, stream: str) -> int:
    runs = set(batch_states(sink.batch_events(stream)))
    return sum(1 for r in sink.read_all(stream) if r.get("_batch_run") and r["_batch_run"] not in runs)


def verify_restore(folder: Path, uri: str, database: str) -> list[dict]:
    """Compare a restored database with its backup. An empty list means every check passed."""
    manifest = check_backup(folder)
    db = _target(uri, database, True)
    problems = []
    if "completed" not in {d["_id"] for d in db["archive_restore_state"].find({})}:
        problems.append({"check": "restore_state", "detail": "restore did not complete"})
    present = set(db.list_collection_names())
    for name, meta in manifest["collections"].items():
        if name not in present:
            problems.append({"check": "collection_missing", "collection": name})
            continue
        count = db[name].count_documents({})
        if count != meta["records"]:
            problems.append({"check": "count", "collection": name, "backup": meta["records"], "restored": count})
        ids = [str(d["_id"]) for d in db[name].find({}, {"_id": 1}).sort("_id", 1)]
        if hashlib.sha256("\n".join(ids).encode()).hexdigest() != meta["ids_sha256"]:
            problems.append({"check": "ids", "collection": name})
        missing = {i["name"] for i in manifest["indexes"].get(name, [])} - ({i["name"] for i in db[name].list_indexes()} - {"_id_"})
        if missing:
            problems.append({"check": "indexes", "collection": name, "missing": sorted(missing)})
        with open(Path(folder) / meta["file"], encoding="utf-8") as f:       # every document equals its backup line
            for line in f:
                original = json_util.loads(line, json_options=JSON)
                if db[name].find_one({"_id": original["_id"]}) != original:
                    problems.append({"check": "document_differs", "collection": name, "_id": str(original["_id"])})
                    break
    sink = _sink_for(db)
    for stream in STREAMS:
        if f"archive_{stream}_batches" in present:
            problems += [{"check": "manifest_vs_records", "stream": stream, **p} for p in verify_manifests(sink, stream)]
            problems += revision_links(sink, stream)
    return problems
