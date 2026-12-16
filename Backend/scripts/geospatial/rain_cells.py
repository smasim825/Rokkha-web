"""M06 / Phase C: which ERA5 cells does each district cover, and (optionally) how much does one cell misrepresent the district?

Step 1  (no network)   python scripts/geospatial/rain_cells.py weights
        Intersects every district with the 0.25 degree ERA5 grid and writes data/ml/rain_cell_weights.json:
        per district the cells holding >= 5% of its area with their area shares, the share the delivered rain point's
        cell covers, and which cells would be needed for an area-weighted district mean. Geometry facts only.

Step 2  (small download, LOCAL only)   python scripts/geospatial/rain_cells.py probe
        Fetches daily ERA5 rain (Open-Meteo Historical Weather API, archive-api) for the cells that are not already a district
        rain point, for ONE monsoon season (2024-06-01..09-30), into the isolated local collection `rain_cell_probe_daily`.
        Every response is checked: the grid cell it returns must be the cell requested (cell_selection=nearest), else rejected.
        Resumable, idempotent, refuses any non-local database, paced under the API limits. Nothing existing is modified.

Step 3  (no network)   python scripts/geospatial/rain_cells.py evaluate
        Compares each district's single point against the area-weighted mean of its cells (declared in advance, see EVALUATION)
        and writes data/ml/rain_representativeness.json. Descriptive evidence: it changes no model input.

EVALUATION (declared before the probe data was read):
  * a district-day gets an area-weighted mean only if ALL its cells (>= 5% area) have a value that day; otherwise it is left out (never zero);
  * weights are the cells' area shares renormalised over the included cells;
  * metrics per district and overall: daily correlation, mean absolute error of daily and of 3-day totals, bias,
    heavy-rain agreement (days the district mean reached 50 / 100 mm that the point also reached), within-district spread (max cell - min cell).
"""
from __future__ import annotations

import argparse
import collections
import json
import math
import statistics
import sys
import time
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from app.modules.geospatial.rain_sampling import area_weighted_mean, heavy_rain_agreement  # noqa: E402

WEIGHTS = ROOT / "data" / "ml" / "rain_cell_weights.json"
REPORT = ROOT / "data" / "ml" / "rain_representativeness.json"
LOCAL_URI, LOCAL_DB = "mongodb://127.0.0.1:27018", "rokkha_p3_journey"
PROBE = "rain_cell_probe_daily"
PIECES = "rain_cell_probe_pieces"
ENDPOINT = "https://archive-api.open-meteo.com/v1/archive"
SEASON = (date(2024, 6, 1), date(2024, 9, 30))
MIN_CELL_SHARE = 0.05
CELL = 0.25


def cell_key(lon: float, lat: float) -> str:
    return f"{lon:.2f},{lat:.2f}"


def build_weights() -> dict:
    from shapely.geometry import Point, box, shape
    districts = json.loads((ROOT / "data/boundaries/bangladesh_districts.geojson").read_text())["features"]
    sites = {s["district_pcode"]: s for s in json.loads((ROOT / "data/ingestion/sites.json").read_text())["sites"] if s["kind"] == "district"}
    grid = _site_cells()
    out = []
    for f in districts:
        pcode, name = f["properties"]["pcode"], f["properties"]["name"]
        poly = shape(f["geometry"])
        x0, y0, x1, y1 = poly.bounds
        shares = {}
        for i in range(math.floor(x0 / CELL) - 1, math.ceil(x1 / CELL) + 1):
            for j in range(math.floor(y0 / CELL) - 1, math.ceil(y1 / CELL) + 1):
                lon, lat = i * CELL, j * CELL
                share = poly.intersection(box(lon - CELL / 2, lat - CELL / 2, lon + CELL / 2, lat + CELL / 2)).area / poly.area
                if share > 0.0005:
                    shares[(lon, lat)] = share
        site = sites[pcode]
        lon, lat = site["location"]["coordinates"]
        point_cell = grid[site["site_id"]]
        kept = {c: s for c, s in shares.items() if s >= MIN_CELL_SHARE}
        total = sum(kept.values())
        out.append({
            "pcode": pcode, "name": name, "rain_site_id": site["site_id"],
            "rain_point": {"lon": lon, "lat": lat, "inside_district": poly.contains(Point(lon, lat))},
            "rain_point_cell": {"lon": point_cell[0], "lat": point_cell[1], "key": cell_key(*point_cell), "share_of_district_area": round(shares.get(point_cell, 0.0), 4)},
            "cells": [{"lon": c[0], "lat": c[1], "key": cell_key(*c), "area_share": round(s, 4), "is_rain_point_cell": c == point_cell}
                      for c, s in sorted(kept.items(), key=lambda kv: -kv[1])],
            "cells_below_5pct_ignored": len(shares) - len(kept), "share_of_area_in_kept_cells": round(total, 4),
        })
    shared_cells = collections.Counter(d["rain_point_cell"]["key"] for d in out)
    return {
        "grid": "ERA5 0.25 degree (Open-Meteo Historical Weather API); a cell is the 0.25 x 0.25 degree square around its centre",
        "min_cell_share": MIN_CELL_SHARE,
        "method": "planar intersection of the district polygon (EPSG:4326, area shares in degrees squared) with each grid square; shares are of the district's area",
        "districts": out,
        "summary": {
            "districts": len(out),
            "distinct_cells_kept": len({c["key"] for d in out for c in d["cells"]}),
            "median_share_of_area_covered_by_the_rain_point_cell": round(statistics.median(d["rain_point_cell"]["share_of_district_area"] for d in out), 3),
            "min_share": round(min(d["rain_point_cell"]["share_of_district_area"] for d in out), 3),
            "districts_whose_point_cell_covers_less_than_half": sum(1 for d in out if d["rain_point_cell"]["share_of_district_area"] < 0.5),
            "districts_with_2_or_more_cells": sum(1 for d in out if len(d["cells"]) >= 2),
            "districts_with_4_or_more_cells": sum(1 for d in out if len(d["cells"]) >= 4),
            "max_cells": max(len(d["cells"]) for d in out),
            "cells_to_fetch_beyond_the_64_points": len({c["key"] for d in out for c in d["cells"] if not c["is_rain_point_cell"]} - set(shared_cells)),
            "two_districts_in_one_cell": sum(1 for v in shared_cells.values() if v > 1),
        },
        "limits": [
            "ERA5 has 0.25 degree resolution: more sample points inside one cell return the SAME value. Finer rain needs a finer source (satellite or radar rain), which is not available here.",
            "Open-Meteo returns the nearest LAND cell by default, so a coastal point can read a cell other than the one it sits in (Cox's Bazar, Noakhali).",
            "Shares are planar on a simplified boundary; they are for weighting, not for area statistics.",
        ],
    }


def _site_cells() -> dict:
    from pymongo import MongoClient
    db = MongoClient(LOCAL_URI, serverSelectionTimeoutMS=4000)[LOCAL_DB]
    return {d["_id"]: tuple(d["g"]) for d in db.rain_daily.aggregate([{"$group": {"_id": "$site_id", "g": {"$first": "$grid_location.coordinates"}}}])}


def probe() -> None:
    import httpx
    from pymongo import MongoClient, ReplaceOne
    weights = json.loads(WEIGHTS.read_text())
    point_cells = {d["rain_point_cell"]["key"] for d in weights["districts"]}
    cells = {}
    for d in weights["districts"]:
        for c in d["cells"]:
            if c["key"] not in point_cells:
                cells[c["key"]] = (c["lon"], c["lat"])
    client = MongoClient(LOCAL_URI, serverSelectionTimeoutMS=4000)
    host, port = client.address
    assert host in ("127.0.0.1", "localhost") and port == 27018, "the probe writes only to the local database"
    db = client[LOCAL_DB]
    db[PROBE].create_index([("cell_key", 1), ("date", 1)], unique=True)
    db[PIECES].create_index([("key", 1)], unique=True)
    days = (SEASON[1] - SEASON[0]).days + 1
    keys = sorted(cells)
    batch = 20
    calls_per_batch = batch * max(1.0, days / 14)
    print(f"cells to fetch {len(keys)}; estimated weighted calls {len(keys) * days / 14:.0f}", flush=True)
    run_id = f"m06-rain-probe-{datetime.now(timezone.utc):%Y%m%dT%H%M%S}"
    with httpx.Client(timeout=120, headers={"User-Agent": "Rokkha-research-m06 (local experiment)"}) as http:
        for i in range(0, len(keys), batch):
            group = keys[i:i + batch]
            pkey = f"{SEASON[0]}|{SEASON[1]}|{group[0]}..{group[-1]}|{len(group)}"
            if db[PIECES].find_one({"key": pkey, "status": "stored"}):
                continue
            params = {"latitude": ",".join(f"{cells[k][1]}" for k in group), "longitude": ",".join(f"{cells[k][0]}" for k in group),
                      "daily": "precipitation_sum", "timezone": "UTC", "start_date": SEASON[0].isoformat(), "end_date": SEASON[1].isoformat(),
                      "models": "era5", "cell_selection": "nearest"}   # models=era5 exactly as app/modules/ingestion/sources.py
            payload = None
            for attempt in range(4):
                try:
                    r = http.get(ENDPOINT, params=params)
                except httpx.TransportError:
                    time.sleep(10 * (attempt + 1)); continue
                if r.status_code == 200:
                    payload = r.json(); break
                if "daily" in r.text.lower() and "limit" in r.text.lower():
                    raise SystemExit("daily API limit reached: stop here and resume later (stored pieces are kept)")
                time.sleep(90 * (attempt + 1))
            if payload is None:
                raise SystemExit("API failed after retries")
            items = payload if isinstance(payload, list) else [payload]
            if len(items) != len(group):
                raise SystemExit(f"expected {len(group)} locations, got {len(items)}")
            docs, problems = [], []
            now = datetime.now(timezone.utc).replace(tzinfo=None)
            for k, item in zip(group, items):
                lon, lat = cells[k]
                if abs(item.get("longitude", 999) - lon) > 0.01 or abs(item.get("latitude", 999) - lat) > 0.01:
                    problems.append(f"{k}: returned cell {item.get('longitude')},{item.get('latitude')} is not the requested cell")
                    continue
                daily = item.get("daily") or {}
                if (item.get("daily_units") or {}).get("precipitation_sum") != "mm" or len(daily.get("time", [])) != days:
                    problems.append(f"{k}: unit or length mismatch")
                    continue
                for t, v in zip(daily["time"], daily["precipitation_sum"]):
                    if v is not None and (v < 0 or v > 1000):
                        problems.append(f"{k}: implausible value on {t}"); v = None
                    docs.append({"cell_key": k, "date": datetime.fromisoformat(t), "precipitation_mm": v, "missing": v is None, "unit": "mm",
                                 "statistic": "24 h total, 00:00-24:00 UTC", "grid_location": {"type": "Point", "coordinates": [item["longitude"], item["latitude"]]},
                                 "provider": "Open-Meteo Historical Weather API (ERA5)", "endpoint": ENDPOINT, "retrieved_at": now, "run_id": run_id,
                                 "processing_version": "m06-1", "validation": {"status": "ok", "flags": []}})
            if docs:
                db[PROBE].bulk_write([ReplaceOne({"cell_key": d["cell_key"], "date": d["date"]}, d, upsert=True) for d in docs])
            db[PIECES].replace_one({"key": pkey}, {"key": pkey, "status": "stored" if not problems else "stored_with_problems", "problems": problems,
                                                   "documents": len(docs), "estimated_calls": calls_per_batch, "retrieved_at": now, "run_id": run_id}, upsert=True)
            print(f"{pkey} docs {len(docs)} problems {len(problems)}", flush=True)
            time.sleep(max(2.0, calls_per_batch / 400 * 60))


def evaluate() -> None:
    from pymongo import MongoClient
    weights = {d["pcode"]: d for d in json.loads(WEIGHTS.read_text())["districts"]}
    db = MongoClient(LOCAL_URI, serverSelectionTimeoutMS=4000)[LOCAL_DB]
    by_cell = collections.defaultdict(dict)
    for d in db[PROBE].find({"missing": False}, {"_id": 0, "cell_key": 1, "date": 1, "precipitation_mm": 1}):
        by_cell[d["cell_key"]][d["date"].date()] = d["precipitation_mm"]
    site_rain = collections.defaultdict(dict)
    lo, hi = SEASON
    for d in db.rain_daily.find({"missing": False, "date": {"$gte": datetime.combine(lo, datetime.min.time()), "$lte": datetime.combine(hi, datetime.min.time())}},
                                {"_id": 0, "site_id": 1, "date": 1, "precipitation_mm": 1}):
        site_rain[d["site_id"]][d["date"].date()] = d["precipitation_mm"]
    # a cell that is ANOTHER district's rain point is not in the probe: its series is that district's stored rain
    for w in weights.values():
        by_cell.setdefault(w["rain_point_cell"]["key"], site_rain.get(w["rain_site_id"], {}))
    days = [lo + timedelta(days=i) for i in range((hi - lo).days + 1)]
    per, pooled = [], {"point": [], "mean": [], "spread": []}
    for pcode, w in sorted(weights.items()):
        point_series = site_rain.get(w["rain_site_id"], {})
        cell_series = {c["key"]: by_cell.get(c["key"], {}) for c in w["cells"]}
        point, mean, spread, covered = [], [], [], 0
        for day in days:
            vals = {k: s.get(day) for k, s in cell_series.items()}
            m = area_weighted_mean({k: v for k, v in vals.items()}, {c["key"]: c["area_share"] for c in w["cells"]})
            p = point_series.get(day)
            if m is None or p is None:
                point.append(None); mean.append(None); spread.append(None)
                continue
            covered += 1
            point.append(p); mean.append(m); spread.append(max(vals.values()) - min(vals.values()))
        ok = [(p, m, s) for p, m, s in zip(point, mean, spread) if m is not None]
        if len(ok) < 30:
            per.append({"pcode": pcode, "name": w["name"], "days_compared": len(ok), "note": "fewer than 30 comparable days: not scored"})
            continue
        P, Mn, S = [x[0] for x in ok], [x[1] for x in ok], [x[2] for x in ok]
        three = lambda arr: [sum(arr[i:i + 3]) for i in range(len(arr) - 2)]  # noqa: E731  (consecutive comparable days only)
        corr = statistics.correlation(P, Mn) if statistics.pstdev(P) > 0 and statistics.pstdev(Mn) > 0 else None
        per.append({
            "pcode": pcode, "name": w["name"], "cells": len(w["cells"]), "point_cell_share": w["rain_point_cell"]["share_of_district_area"],
            "days_compared": len(ok), "correlation_daily": None if corr is None else round(corr, 3),
            "mae_daily_mm": round(statistics.fmean(abs(a - b) for a, b in zip(P, Mn)), 2), "bias_mm": round(statistics.fmean(p - m for p, m in zip(P, Mn)), 2),
            "mean_district_rain_mm": round(statistics.fmean(Mn), 2),
            "mae_3day_mm": round(statistics.fmean(abs(a - b) for a, b in zip(three(P), three(Mn))), 2),
            "heavy_50": heavy_rain_agreement(P, Mn, 50.0), "heavy_100": heavy_rain_agreement(P, Mn, 100.0),
            "median_spread_mm": round(statistics.median(S), 2), "p90_spread_mm": round(sorted(S)[int(0.9 * (len(S) - 1))], 2),
        })
        pooled["point"] += P; pooled["mean"] += Mn; pooled["spread"] += S
    scored = [r for r in per if "correlation_daily" in r]
    report = {
        "season": [SEASON[0].isoformat(), SEASON[1].isoformat()], "districts": per,
        "overall": {
            "district_days_compared": len(pooled["point"]), "districts_scored": len(scored),
            "median_district_correlation": round(statistics.median(r["correlation_daily"] for r in scored if r["correlation_daily"] is not None), 3),
            "pooled_mae_daily_mm": round(statistics.fmean(abs(a - b) for a, b in zip(pooled["point"], pooled["mean"])), 2),
            "pooled_mean_district_rain_mm": round(statistics.fmean(pooled["mean"]), 2),
            "pooled_heavy_50": heavy_rain_agreement(pooled["point"], pooled["mean"], 50.0), "pooled_heavy_100": heavy_rain_agreement(pooled["point"], pooled["mean"], 100.0),
            "share_of_district_days_with_cell_spread_over_20mm": round(sum(1 for s in pooled["spread"] if s > 20) / len(pooled["spread"]), 3),
            "median_mae_3day_mm": round(statistics.median(r["mae_3day_mm"] for r in scored), 2),
        },
        "method": "area-weighted mean of the district's ERA5 cells (>= 5% area each) vs the single cell read at the district's rain point; days with any missing cell are left out",
        "source": "ERA5 daily rain via Open-Meteo Historical Weather API; the point cells come from local rain_daily, the other cells from local rain_cell_probe_daily",
        "limits": ["One monsoon season (Jun-Sep 2024): descriptive, not a climatology.", "ERA5 is a 0.25 degree product: its district mean is an estimate, not an observation, and cannot see variation inside a cell."],
    }
    REPORT.write_text(json.dumps(report, indent=1, ensure_ascii=False) + "\n")
    print(json.dumps(report["overall"], indent=1))


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("step", choices=["weights", "probe", "evaluate"])
    step = ap.parse_args().step
    if step == "weights":
        data = build_weights()
        WEIGHTS.write_text(json.dumps(data, indent=1, ensure_ascii=False) + "\n")
        print(json.dumps(data["summary"], indent=1))
    elif step == "probe":
        probe()
    else:
        evaluate()
