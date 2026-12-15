"""
Import physical station and observation records into MongoDB (NOT run automatically, NOT run for production).

Reads the files written by scripts/fetch_ffwc_public_tables.py and upserts them by _id into
hydro_physical_stations and hydro_observations. The _id of an observation is built from station, variable,
kind, time and source, so a rerun replaces records instead of duplicating them.

Refused: Atlas addresses without --allow-remote, and the database name "hydro_check" (the existing
river-network check database must stay as it is). The target is explicit; there is no default.
"""

import argparse
import json
import sys
from datetime import datetime
from pathlib import Path

from pymongo import ASCENDING, MongoClient, ReplaceOne

BACKEND = Path(__file__).resolve().parent.parent
DEFAULT_SOURCE = BACKEND / "data" / "hydro" / "processed"
PROTECTED_DATABASES = {"hydro_check"}


class ImportRefused(Exception):
    pass


def _revive(observations):
    for o in observations:
        for key in ("observed_at", "fetched_at"):
            if isinstance(o[key], str):
                o[key] = datetime.fromisoformat(o[key])
        yield o


def run_import(uri, database, source=DEFAULT_SOURCE, allow_remote=False):
    if database in PROTECTED_DATABASES:
        raise ImportRefused(f"Refusing to write to the protected database {database!r}.")
    if ("mongodb.net" in uri or uri.startswith("mongodb+srv")) and not allow_remote:
        raise ImportRefused("Refusing a remote MongoDB (Atlas) without --allow-remote; that is the owner's decision.")
    source = Path(source)
    stations = json.loads((source / "physical_stations_ffwc.json").read_text(encoding="utf-8"))
    observations = list(_revive(json.loads((source / "observations_ffwc.json").read_text(encoding="utf-8"))))
    for s in stations:
        if s.get("record_class") != "physical_gauge":
            raise ImportRefused(f"{s.get('_id')}: not a physical_gauge record")
    for o in observations:
        if o["kind"] not in ("observed", "forecast", "modelled") or not o["observed_at"].tzinfo:
            raise ImportRefused(f"{o['_id']}: invalid kind or timestamp")
    db = MongoClient(uri, serverSelectionTimeoutMS=5000)[database]
    db["hydro_physical_stations"].bulk_write([ReplaceOne({"_id": s["_id"]}, s, upsert=True) for s in stations], ordered=False)
    db["hydro_observations"].bulk_write([ReplaceOne({"_id": o["_id"]}, o, upsert=True) for o in observations], ordered=False)
    db["hydro_observations"].create_index([("station_key", ASCENDING), ("variable", ASCENDING), ("observed_at", ASCENDING)], name="station_var_time")
    return {"stations": len(stations), "observations": len(observations)}


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--uri", required=True)
    p.add_argument("--database", required=True)
    p.add_argument("--source", default=str(DEFAULT_SOURCE))
    p.add_argument("--allow-remote", action="store_true")
    a = p.parse_args()
    try:
        print(run_import(a.uri, a.database, a.source, a.allow_remote))
    except ImportRefused as error:
        sys.exit(str(error))


if __name__ == "__main__":
    main()
