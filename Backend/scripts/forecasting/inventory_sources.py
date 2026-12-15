"""
Inventory of every data source that could feed a river water-level forecast. READ ONLY.

Counts, date ranges, gaps and missingness are computed from the real records:
    MongoDB (the database named in an env file, queried with count / aggregate only: nothing is written)
        rain_daily, rain_recent_daily, river_discharge_daily, rain_forecast_hourly, flood_predictions, ingestion_runs
    data/hydro/raw/ffwc/*/observed.html          saved public FFWC tables (one file per day fetched)
    data/hydro/processed/physical_stations_ffwc.json, observations_ffwc.json
    data/labels/district_flood_observations.json satellite labels (Copernicus GFM)

Output: data/forecasting/outputs/inventory.json (git-ignored). The connection string is never printed.

Usage (from Backend):  python scripts/forecasting/inventory_sources.py --env /path/to/Backend/.env
"""

import argparse
import json
import sys
from collections import Counter
from datetime import date, datetime, timedelta
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(BACKEND))

OUT = BACKEND / "data" / "forecasting" / "outputs" / "inventory.json"


def read_env(path):
    values = {}
    for line in Path(path).read_text().splitlines():
        if "=" in line and not line.lstrip().startswith("#"):
            k, v = line.split("=", 1)
            values[k.strip()] = v.strip().strip("\"'")
    return values


def iso(v):
    return v.isoformat() if isinstance(v, (datetime, date)) else v


def daily_series(db, collection, value_field):
    """Per-site coverage of a daily collection, from the stored records."""
    c = db[collection]
    rows = list(c.aggregate([{"$group": {
        "_id": "$site_id", "n": {"$sum": 1}, "first": {"$min": "$date"}, "last": {"$max": "$date"},
        "missing": {"$sum": {"$cond": [{"$eq": ["$missing", True]}, 1, 0]}},
        "distinct_days": {"$addToSet": "$date"}}}]))
    sites = {}
    for r in rows:
        days = len(r["distinct_days"])
        span = (r["last"] - r["first"]).days + 1
        sites[r["_id"]] = {"records": r["n"], "distinct_days": days, "first": iso(r["first"]), "last": iso(r["last"]),
                           "calendar_days_in_span": span, "days_absent_from_span": span - days,
                           "records_flagged_missing": r["missing"]}
    total = sum(s["records"] for s in sites.values())
    miss = sum(s["records_flagged_missing"] for s in sites.values())
    absent = sum(s["days_absent_from_span"] for s in sites.values())
    span = sum(s["calendar_days_in_span"] for s in sites.values())
    sample = c.find_one({}, {"_id": 0, "unit": 1, "statistic": 1, "source": 1, "is_forecast": 1})
    return {"sites": len(sites), "records": total, "flagged_missing": miss,
            "missing_share_of_records": round(miss / total, 5) if total else None,
            "days_absent_share_of_span": round(absent / span, 5) if span else None,
            "first": min((s["first"] for s in sites.values()), default=None),
            "last": max((s["last"] for s in sites.values()), default=None),
            "sample_metadata": sample, "per_site": sites}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--env", required=True)
    args = parser.parse_args()
    from pymongo import MongoClient
    env = read_env(args.env)
    db = MongoClient(env["MONGODB_URI"], serverSelectionTimeoutMS=10000)[env["MONGODB_DATABASE"]]
    out = {"generated_at": datetime.utcnow().isoformat() + "Z", "database_reads": "count/aggregate/find only"}

    out["rain_daily_era5"] = daily_series(db, "rain_daily", "precipitation_mm")
    out["rain_recent_daily_gfs"] = daily_series(db, "rain_recent_daily", "precipitation_mm")
    out["river_discharge_daily_glofas"] = daily_series(db, "river_discharge_daily", "discharge_m3s")

    f = db["rain_forecast_hourly"]
    vintages = list(f.aggregate([{"$group": {"_id": "$fetched_at", "n": {"$sum": 1}, "first_valid": {"$min": "$valid_time"},
                                             "last_valid": {"$max": "$valid_time"}}}, {"$sort": {"_id": 1}}]))
    out["rain_forecast_hourly_gfs"] = {
        "records": f.estimated_document_count(), "distinct_fetch_times": len(vintages),
        "fetch_times": [iso(v["_id"]) for v in vintages],
        "valid_time_first": min((iso(v["first_valid"]) for v in vintages), default=None),
        "valid_time_last": max((iso(v["last_valid"]) for v in vintages), default=None),
        "sample_metadata": f.find_one({}, {"_id": 0, "unit": 1, "accumulation": 1, "source": 1}),
        "sites": len(f.distinct("site_id")),
    }
    out["ingestion_run_kinds"] = {r["_id"]: r["n"] for r in db["ingestion_runs"].aggregate(
        [{"$group": {"_id": {"k": "$kind", "s": "$status"}, "n": {"$sum": 1}}}], allowDiskUse=True) for r in [{"_id": f"{r['_id']['k']}/{r['_id']['s']}", "n": r["n"]}]}
    p = db["flood_predictions"]
    out["flood_predictions"] = {"records": p.estimated_document_count(),
                                "versions": p.distinct("model_version"),
                                "first": iso(next(p.find({}, {"target_date": 1}).sort("target_date", 1).limit(1), {}).get("target_date")),
                                "last": iso(next(p.find({}, {"target_date": 1}).sort("target_date", -1).limit(1), {}).get("target_date"))}

    # FFWC saved tables
    snaps = sorted((BACKEND / "data" / "hydro" / "raw" / "ffwc").glob("*/observed.html"))
    stations = json.loads((BACKEND / "data" / "hydro" / "processed" / "physical_stations_ffwc.json").read_text())
    obs = json.loads((BACKEND / "data" / "hydro" / "processed" / "observations_ffwc.json").read_text())
    flags = Counter(f for o in obs for f in (o["quality_flags"] or ["none"]))
    out["ffwc_public_table"] = {
        "saved_snapshots": [s.parent.name for s in snaps], "stations": len(stations),
        "stations_with_official_id": sum(1 for s in stations if s["official_station_id"]),
        "stations_with_coordinates": sum(1 for s in stations if s["location"]),
        "observations": len(obs), "observation_times": sorted({o["observed_at"] for o in obs}),
        "quality_flags": dict(flags),
        "observations_with_value": sum(1 for o in obs if o["value"] is not None),
        "stations_with_any_value": len({o["station_key"] for o in obs if o["value"] is not None}),
        "stations_with_two_valid_values": sum(1 for k, n in Counter(o["station_key"] for o in obs if o["value"] is not None).items() if n >= 2),
    }

    labels = json.loads((BACKEND / "data" / "labels" / "district_flood_observations.json").read_text())
    keys = list(labels.keys())
    out["satellite_labels"] = {"top_level_keys": keys[:12]}
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(out, indent=1, default=iso), encoding="utf-8")
    print("written", OUT)


if __name__ == "__main__":
    main()
