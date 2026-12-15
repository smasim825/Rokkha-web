"""
Import the processed river-network foundation into MongoDB.

Reads data/hydro/processed/ (made by scripts/build_hydro_foundation.py) and
writes ONLY the new hydro_* collections. It never touches any other collection,
the production model, live observations or the legacy station assignments.

Safe to rerun:
  * every document's _id comes from the source (HYRIV_ID, HYBAS_ID, "pcode:id"), and
    documents are upserted by _id, so a rerun replaces instead of duplicating;
  * hydro_imports gets a 'running' record first and 'complete' only after every
    collection is written; the API refuses to answer while the newest record is not
    'complete', so a failed run is visible and cannot be mistaken for good data;
  * the run is refused when the manifest shows duplicate ids, dangling references,
    cycles or inconsistent up/downstream links;
  * documents that are no longer in the processed files are removed only with --prune.

The target is explicit. There is no default and a MongoDB Atlas address is refused
unless --allow-remote is given (that is a decision for the project owner).

Usage (from the Backend folder):
    python scripts/import_hydro_foundation.py --uri mongodb://127.0.0.1:27018 --database hydro_check
"""

import argparse
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

from pymongo import ASCENDING, MongoClient, ReplaceOne

BACKEND = Path(__file__).resolve().parent.parent
DEFAULT_SOURCE = BACKEND / "data" / "hydro" / "processed"
BATCH = 2000

FILES = (
    ("hydro_reaches", "reaches.ndjson"),
    ("hydro_basins", "basins.ndjson"),
    ("hydro_district_reach_links", "district_reach_links.ndjson"),
    ("hydro_district_basin_links", "district_basin_links.ndjson"),
)


class ImportRefused(Exception):
    pass


def read_ndjson(path):
    with open(path, encoding="utf-8") as f:
        for line in f:
            yield json.loads(line)


def check_manifest(manifest):
    """Refuse a processed set whose own validation found structural problems."""
    problems = []
    for part in ("reaches", "basins"):
        v = manifest["validation"][part]
        for key in ("duplicate_ids", "dangling_downstream_references", "cycles"):
            if v[key]:
                problems.append(f"{part}: {key} = {len(v[key])}")
        if not v["upstream_downstream_consistent"]:
            problems.append(f"{part}: upstream and downstream links are not consistent")
    if problems:
        raise ImportRefused("The processed data failed validation: " + "; ".join(problems))


def upsert(collection, docs, fail_after=None):
    ids, written = set(), 0
    batch = []
    for doc in docs:
        ids.add(doc["_id"])
        batch.append(ReplaceOne({"_id": doc["_id"]}, doc, upsert=True))
        if len(batch) >= BATCH:
            collection.bulk_write(batch, ordered=False)
            written += len(batch)
            batch = []
            if fail_after is not None and written >= fail_after:
                raise RuntimeError("simulated failure (test)")
    if batch:
        collection.bulk_write(batch, ordered=False)
        written += len(batch)
        if fail_after is not None and written >= fail_after:
            raise RuntimeError("simulated failure (test)")
    return ids, written


def run_import(uri, database, source=DEFAULT_SOURCE, prune=False, allow_remote=False, fail_after=None):
    if ("mongodb.net" in uri or uri.startswith("mongodb+srv")) and not allow_remote:
        raise ImportRefused("Refusing to write to a remote MongoDB (Atlas) without --allow-remote. "
                            "Importing into the live database is the project owner's decision.")
    source = Path(source)
    manifest = json.loads((source / "manifest.json").read_text(encoding="utf-8"))
    check_manifest(manifest)

    client = MongoClient(uri, serverSelectionTimeoutMS=5000)
    db = client[database]
    started = datetime.now(timezone.utc)
    record = {"started_at": started, "status": "running", "processed_on": manifest["processed_on"],
              "sources": manifest["sources"], "citation": manifest["citation"], "license": manifest["license"],
              "selection": manifest["selection"], "expected_counts": manifest["counts"]}
    import_id = db["hydro_imports"].insert_one(record).inserted_id
    try:
        counts = {}
        for name, filename in FILES:
            ids, written = upsert(db[name], read_ndjson(source / filename), fail_after)
            counts[name] = written
            if prune:
                db[name].delete_many({"_id": {"$nin": list(ids)}})
        stations = json.loads((source / "station_links.json").read_text(encoding="utf-8"))
        ids, counts["hydro_stations"] = upsert(db["hydro_stations"], stations)
        summary = [{"_id": p, **e} for p, e in json.loads((source / "district_summary.json").read_text(encoding="utf-8")).items()]
        ids2, counts["hydro_district_summary"] = upsert(db["hydro_district_summary"], summary)
        if prune:
            db["hydro_stations"].delete_many({"_id": {"$nin": list(ids)}})
            db["hydro_district_summary"].delete_many({"_id": {"$nin": list(ids2)}})

        db["hydro_reaches"].create_index([("source.NEXT_DOWN", ASCENDING)], name="next_down")
        db["hydro_basins"].create_index([("source.NEXT_DOWN", ASCENDING)], name="next_down")
        db["hydro_district_reach_links"].create_index([("pcode", ASCENDING), ("ord_flow", ASCENDING)], name="pcode_ord")
        db["hydro_district_reach_links"].create_index([("hyriv_id", ASCENDING)], name="reach")
        db["hydro_district_basin_links"].create_index([("pcode", ASCENDING)], name="pcode")

        expected = {"hydro_reaches": manifest["counts"]["reaches"], "hydro_basins": manifest["counts"]["basins"],
                    "hydro_district_reach_links": manifest["counts"]["district_reach_links"],
                    "hydro_district_basin_links": manifest["counts"]["district_basin_links"]}
        for name, want in expected.items():
            if counts[name] != want:
                raise RuntimeError(f"{name}: wrote {counts[name]} documents, the manifest says {want}")
        db["hydro_imports"].update_one({"_id": import_id}, {"$set": {
            "status": "complete", "finished_at": datetime.now(timezone.utc), "written": counts}})
        return counts
    except Exception as error:
        db["hydro_imports"].update_one({"_id": import_id}, {"$set": {
            "status": "failed", "finished_at": datetime.now(timezone.utc), "error": str(error)}})
        raise


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--uri", required=True)
    parser.add_argument("--database", required=True)
    parser.add_argument("--source", default=str(DEFAULT_SOURCE))
    parser.add_argument("--prune", action="store_true")
    parser.add_argument("--allow-remote", action="store_true")
    a = parser.parse_args()
    try:
        counts = run_import(a.uri, a.database, a.source, a.prune, a.allow_remote)
    except ImportRefused as error:
        sys.exit(str(error))
    print("imported:", json.dumps(counts))


if __name__ == "__main__":
    main()
