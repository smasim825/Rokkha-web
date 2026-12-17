"""
Milestone 03 candidate inputs: everything EXCEPT satellite flood persistence. Read-only, offline.

Each feature family says where it comes from and why it may help. None carries observed flood state:
  rain_*            ERA5 at the district's rain point (already in the training table)
  rain derived      antecedent rain (days 15-30), rain of days 4-7, share of the month's rain in the last week,
                    and anomalies against the district's own rain in the same calendar month of the FIT years only
  daily rain (T2)   wet-day run, wet days in 14, largest single day in 7: need the full daily series (local backfill)
  spatial rain (T2) mean 3- and 7-day rain of the other districts within 75 km, and of districts in HydroBASINS level-7
                    sub-basins UPSTREAM of this district (network NEXT_DOWN). Bangladesh points only: rain falling in India,
                    Nepal or Tibet is not seen here (GloFAS discharge carries that).
  river (GloFAS)    production river features, plus: discharge against the same cell's day-of-year median of the FIT years,
                    1-day and 7-day log change. Modelled discharge at a grid cell, never a gauge.
  static            JRC hazard shares, JRC permanent water share, HydroRIVERS river density and largest river reaching the
                    district, HydroBASINS coastal share and largest upstream area, the river-link class rank. Geometry and
                    long-term means only.
  month             calendar month.

Excluded on purpose: last_flooded_share, days_since_last_observation, max_flooded_share_14d (satellite persistence) and the
UNOSAT event history in data/flood (its events fall inside the label years, so it would leak flood state).
"""
from __future__ import annotations

import csv
import hashlib
import json
import math
from collections import defaultdict
from datetime import date, timedelta
from pathlib import Path

import numpy as np

BACKEND = Path(__file__).resolve().parents[2]
ML = BACKEND / "data" / "ml"
HYDRO = BACKEND / "data" / "hydro" / "processed"
EXTRACT = BACKEND / "data" / "forecasting" / "outputs" / "extract"

PERSISTENCE = ["last_flooded_share", "days_since_last_observation", "max_flooded_share_14d"]
RAIN = ["rain_1d", "rain_3d", "rain_7d", "rain_14d", "rain_30d"]
RIVER = ["river_log_discharge", "river_change_3d", "river_vs_30d_mean", "river_distance_km"]
HAZARD = ["hazard_share_10yr", "hazard_share_100yr"]
PRODUCTION = RAIN + RIVER + HAZARD + PERSISTENCE + ["month"]

RAIN_DERIVED = ["rain_days_4_7", "rain_days_15_30", "rain_week_share_of_month", "rain_7d_anomaly", "rain_30d_anomaly"]
RIVER_EXTRA = ["river_doy_anomaly", "river_change_1d", "river_change_7d"]
STATIC_EXTRA = ["permanent_water_share", "river_km_per_100km2", "major_river_km_per_100km2", "largest_river_upland_log10",
                "coastal_basin_share", "largest_upstream_area_log10", "river_link_rank"]
DAILY_RAIN = ["wet_day_run", "wet_days_14d", "max_1d_rain_7d"]
SPATIAL_RAIN = ["neighbour_rain_3d", "neighbour_rain_7d", "upstream_rain_3d", "upstream_rain_7d", "upstream_districts"]

LINEAGE = {
    **{f: ("ERA5 reanalysis rain at the district point (training table)", "rain", False) for f in RAIN},
    "rain_days_4_7": ("rain_7d - rain_3d", "rain", False),
    "rain_days_15_30": ("rain_30d - rain_14d (antecedent wetness)", "rain", False),
    "rain_week_share_of_month": ("rain_7d / (rain_30d + 1 mm)", "rain", False),
    "rain_7d_anomaly": ("rain_7d / mean rain_7d of the same district and month in 2016-2021 rows", "rain", False),
    "rain_30d_anomaly": ("rain_30d / mean rain_30d of the same district and month in 2016-2021 rows", "rain", False),
    **{f: ("GloFAS modelled discharge at the nearest of 9 cells (training table)", "river", False) for f in RIVER},
    "river_doy_anomaly": ("log10 discharge yesterday minus log10 median of the same cell, +-15 days of year, 2016-2021 (GloFAS extract)", "river", False),
    "river_change_1d": ("log10 change, day before yesterday to yesterday (GloFAS extract)", "river", False),
    "river_change_7d": ("log10 change over the 7 days to yesterday (GloFAS extract)", "river", False),
    **{f: ("JRC modelled flood hazard map, static", "static", False) for f in HAZARD},
    "permanent_water_share": ("JRC permanent water (not flood), static (district_static.json)", "static", False),
    "river_km_per_100km2": ("HydroRIVERS reach length inside the district per 100 km2", "static", False),
    "major_river_km_per_100km2": ("HydroRIVERS length of reaches with upland area >= 10,000 km2, per 100 km2", "static", False),
    "largest_river_upland_log10": ("log10 of the largest upland area among reaches touching the district", "static", False),
    "coastal_basin_share": ("share of the district in HydroBASINS level-7 sub-basins flagged COAST", "static", False),
    "largest_upstream_area_log10": ("log10 largest UP_AREA of sub-basins covering >= 5% of the district", "static", False),
    "river_link_rank": ("river-link class (0 not_local/unavailable, 1 nearby_unverified, 2 verified_catchment, 3 verified_local)", "static", False),
    "wet_day_run": ("consecutive days >= 1 mm ending yesterday (ERA5 daily, local backfill)", "rain", False),
    "wet_days_14d": ("days >= 1 mm in the 14 days to yesterday", "rain", False),
    "max_1d_rain_7d": ("largest single-day total in the 7 days to yesterday", "rain", False),
    "neighbour_rain_3d": ("mean rain_3d of the other district points within 75 km", "spatial", False),
    "neighbour_rain_7d": ("mean rain_7d of the other district points within 75 km", "spatial", False),
    "upstream_rain_3d": ("mean rain_3d of district points in upstream HydroBASINS level-7 sub-basins (Bangladesh only)", "spatial", False),
    "upstream_rain_7d": ("mean rain_7d of district points in upstream sub-basins (Bangladesh only)", "spatial", False),
    "upstream_districts": ("number of districts upstream through the sub-basin network", "spatial", False),
    "month": ("calendar month of the target day", "calendar", False),
}

FIT_YEARS = range(2016, 2022)


def sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def read_rows():
    rows = []
    for path in (ML / "training_table.csv", ML / "check_table_2025.csv"):
        rows += list(csv.DictReader(path.open(newline="")))
    for r in rows:
        r["_date"] = date.fromisoformat(r["date"])
        r["_year"] = int(r["year"])
    return rows


def num(v):
    return float(v) if v not in ("", None) else math.nan


# ------------------------------------------------------------------ static

def static_features() -> dict[str, dict]:
    static = {d["pcode"]: d for d in json.loads((ML / "district_static.json").read_text())["districts"]}
    area = {f["properties"]["pcode"]: f["properties"]["area_sqkm"]
            for f in json.loads((BACKEND / "data" / "boundaries" / "bangladesh_districts.geojson").read_text())["features"]}
    reaches = defaultdict(list)
    for line in (HYDRO / "district_reach_links.ndjson").open():
        r = json.loads(line)
        reaches[r["pcode"]].append(r)
    basins = {}
    for line in (HYDRO / "basins.ndjson").open():
        b = json.loads(line)
        basins[b["_id"]] = b["source"]
    basin_links = defaultdict(list)
    for line in (HYDRO / "district_basin_links.ndjson").open():
        b = json.loads(line)
        basin_links[b["pcode"]].append(b)
    links = {d["pcode"]: d["class"] for d in json.loads((ML / "river_link_credibility.json").read_text())["districts"]}
    rank = {"not_local": 0, "unavailable": 0, "nearby_unverified": 1, "verified_catchment": 2, "verified_local": 3}

    out = {}
    for pcode, s in static.items():
        a = area[pcode]
        rs = reaches[pcode]
        bl = basin_links[pcode]
        out[pcode] = {
            "permanent_water_share": s.get("permanent_water_share", math.nan),
            "river_km_per_100km2": 100 * sum(r["length_inside_km"] for r in rs) / a,
            "major_river_km_per_100km2": 100 * sum(r["length_inside_km"] for r in rs if r["upland_skm"] >= 10_000) / a,
            "largest_river_upland_log10": math.log10(max(r["upland_skm"] for r in rs)) if rs else math.nan,
            "coastal_basin_share": sum(b["district_area_share"] for b in bl if basins.get(b["hybas_id"], {}).get("COAST") == 1),
            "largest_upstream_area_log10": math.log10(max([b["up_area_skm"] for b in bl if b["district_area_share"] >= 0.05] or [math.nan])),
            "river_link_rank": rank.get(links.get(pcode), 0),
        }
    return out


def upstream_districts() -> dict[str, list[str]]:
    """District -> districts whose sub-basins drain (through NEXT_DOWN) into a sub-basin covering >= 5% of it."""
    basins = {}
    for line in (HYDRO / "basins.ndjson").open():
        b = json.loads(line)
        basins[b["_id"]] = b["source"]["NEXT_DOWN"]
    covers = defaultdict(set)   # pcode -> basins covering >= 5%
    in_basin = defaultdict(set)  # basin -> pcodes with >= 5% in it
    for line in (HYDRO / "district_basin_links.ndjson").open():
        b = json.loads(line)
        if b["district_area_share"] >= 0.05:
            covers[b["pcode"]].add(b["hybas_id"])
            in_basin[b["hybas_id"]].add(b["pcode"])

    def downstream(basin):
        seen, cur = [], basins.get(basin, 0)
        while cur and cur not in seen and len(seen) < 500:
            seen.append(cur)
            cur = basins.get(cur, 0)
        return set(seen)

    down = {b: downstream(b) for b in basins}
    out = {}
    for pcode, own in covers.items():
        ups = {b for b, ds in down.items() if ds & own and b not in own}
        out[pcode] = sorted({p for b in ups for p in in_basin.get(b, ()) if p != pcode})
    return out


# ------------------------------------------------------------------ river (GloFAS extract)

def river_series() -> dict[str, dict[date, float]]:
    out = defaultdict(dict)
    for r in csv.DictReader((EXTRACT / "glofas_discharge_reanalysis.csv").open(newline="")):
        if r["missing"] != "True" and r["discharge_m3s"] not in ("", None):
            out[r["site_id"]][date.fromisoformat(r["date"])] = float(r["discharge_m3s"])
    return out


def river_climatology(series):
    """Per cell and day of year: median log10 discharge over FIT years, +-15 days."""
    clim = {}
    for site, values in series.items():
        by_doy = defaultdict(list)
        for d, v in values.items():
            if d.year in FIT_YEARS and v > 0:
                by_doy[d.timetuple().tm_yday].append(math.log10(v))
        clim[site] = {}
        for doy in range(1, 367):
            pool = [x for k in range(doy - 15, doy + 16) for x in by_doy.get((k - 1) % 366 + 1, [])]
            clim[site][doy] = float(np.median(pool)) if pool else math.nan
    return clim


# ------------------------------------------------------------------ daily rain (local backfill, tier 2)

def load_daily_rain(uri="mongodb://127.0.0.1:27018", database="rokkha_p3_journey"):
    """{site_id: {date: mm}} from the LOCAL dev database (read-only). None if the 2016-2025 backfill is incomplete."""
    from pymongo import MongoClient
    out = defaultdict(dict)
    with MongoClient(uri, serverSelectionTimeoutMS=4000) as client:
        for d in client[database]["rain_daily"].find({"missing": False}, {"site_id": 1, "date": 1, "precipitation_mm": 1, "_id": 0}):
            out[d["site_id"]][d["date"].date()] = d["precipitation_mm"]
    years = defaultdict(int)
    for values in out.values():
        for d in values:
            years[d.year] += 1
    complete = all(years.get(y, 0) >= 64 * 270 for y in range(2016, 2026))
    return (out if complete else None), dict(sorted(years.items()))


def site_points():
    sites = json.loads((BACKEND / "data" / "ingestion" / "sites.json").read_text())["sites"]
    return {s["district_pcode"]: (s["site_id"], s["location"]["coordinates"]) for s in sites if s["kind"] == "district"}


def km(a, b):
    (lon1, lat1), (lon2, lat2) = a, b
    p1, p2 = math.radians(lat1), math.radians(lat2)
    h = math.sin((p2 - p1) / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(math.radians(lon2 - lon1) / 2) ** 2
    return 12742 * math.asin(math.sqrt(h))


def window(series, target, days):
    vals = [series.get(target - timedelta(days=k)) for k in range(1, days + 1)]
    return None if any(v is None for v in vals) else sum(vals)


# ------------------------------------------------------------------ assemble

def build(rows, daily_rain=None):
    """Adds every candidate feature to each row (in place) and returns the list of feature names actually available."""
    static = static_features()
    rivers = river_series()
    clim = river_climatology(rivers)
    statics = {d["pcode"]: d for d in json.loads((ML / "district_static.json").read_text())["districts"]}

    # rain climatology per district x month, fit years only
    sums = defaultdict(lambda: [0.0, 0.0, 0])
    for r in rows:
        if r["_year"] in FIT_YEARS:
            s = sums[(r["pcode"], r["_date"].month)]
            s[0] += num(r["rain_7d"]); s[1] += num(r["rain_30d"]); s[2] += 1

    for r in rows:
        f = {k: num(r[k]) for k in RAIN + RIVER + HAZARD + PERSISTENCE}
        f["month"] = r["_date"].month
        f["rain_days_4_7"] = f["rain_7d"] - f["rain_3d"]
        f["rain_days_15_30"] = f["rain_30d"] - f["rain_14d"]
        f["rain_week_share_of_month"] = f["rain_7d"] / (f["rain_30d"] + 1.0)
        s = sums.get((r["pcode"], r["_date"].month))
        f["rain_7d_anomaly"] = f["rain_7d"] / (s[0] / s[2] + 1.0) if s and s[2] else math.nan
        f["rain_30d_anomaly"] = f["rain_30d"] / (s[1] / s[2] + 1.0) if s and s[2] else math.nan

        site = statics[r["pcode"]]["river_site_id"]
        q = rivers.get(site, {})
        t = r["_date"]
        y1, y2, y8 = q.get(t - timedelta(days=1)), q.get(t - timedelta(days=2)), q.get(t - timedelta(days=8))
        lg = lambda v: math.log10(v) if v and v > 0 else math.nan  # noqa: E731
        f["river_doy_anomaly"] = lg(y1) - clim.get(site, {}).get((t - timedelta(days=1)).timetuple().tm_yday, math.nan) if y1 else math.nan
        f["river_change_1d"] = lg(y1) - lg(y2) if y1 and y2 else math.nan
        f["river_change_7d"] = lg(y1) - lg(y8) if y1 and y8 else math.nan
        f.update(static[r["pcode"]])
        r["_f"] = f

    names = [n for n in RAIN + RAIN_DERIVED + RIVER + RIVER_EXTRA + HAZARD + STATIC_EXTRA + ["month"]]
    lineage_check = None

    if daily_rain is not None:
        points = site_points()
        neighbours = {p: [q for q in points if q != p and km(points[p][1], points[q][1]) <= 75] for p in points}
        ups = upstream_districts()
        mism = 0
        for r in rows:
            f, t = r["_f"], r["_date"]
            own = daily_rain.get(points[r["pcode"]][0], {})
            # lineage: our own 7-day window must equal the training table's (same ERA5 source)
            w7 = window(own, t, 7)
            if w7 is not None and not math.isnan(f["rain_7d"]) and abs(w7 - f["rain_7d"]) > 0.15:
                mism += 1
            run = 0
            while own.get(t - timedelta(days=run + 1), 0) >= 1.0 and run < 60:
                run += 1
            f["wet_day_run"] = run if own.get(t - timedelta(days=1)) is not None else math.nan
            last14 = [own.get(t - timedelta(days=k)) for k in range(1, 15)]
            f["wet_days_14d"] = sum(v >= 1.0 for v in last14) if None not in last14 else math.nan
            last7 = last14[:7]
            f["max_1d_rain_7d"] = max(last7) if None not in last7 else math.nan

            def area_mean(pcodes, days):
                vals = [window(daily_rain.get(points[p][0], {}), t, days) for p in pcodes]
                vals = [v for v in vals if v is not None]
                return float(np.mean(vals)) if vals else math.nan

            f["neighbour_rain_3d"] = area_mean(neighbours[r["pcode"]], 3)
            f["neighbour_rain_7d"] = area_mean(neighbours[r["pcode"]], 7)
            up = ups.get(r["pcode"], [])
            f["upstream_rain_3d"] = area_mean(up, 3) if up else math.nan
            f["upstream_rain_7d"] = area_mean(up, 7) if up else math.nan
            f["upstream_districts"] = len(up)
        names += DAILY_RAIN + SPATIAL_RAIN
        lineage_check = {"rows_compared": len(rows), "rain_7d_mismatches_over_0.15mm": mism}

    return names, lineage_check
