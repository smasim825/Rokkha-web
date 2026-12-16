"""M06 / Phase D: static terrain and flood-exposure facts per district, with evidence that they matter.

Steps:   python scripts/geospatial/terrain.py fetch      (27 public DEM tiles, about 150 MB, once)
         python scripts/geospatial/terrain.py analyze    (offline)  ->  data/ml/district_terrain.json

Sources and honesty rules
  * Elevation: Copernicus DEM GLO-90 (3 arc-second, about 90 m), AWS Open Data (copernicus-dem-90m), free licence with attribution
    (Copernicus DEM, (c) DLR e.V. 2010-2014 and (c) Airbus Defence and Space GmbH 2014-2018, provided under COPERNICUS by the EU and ESA;
    DOI 10.5270/ESA-c5d3d65). A SURFACE model (trees and buildings included), whole metres, vertical error of several metres. Bangladesh's
    floodplain relief is of the same size, so a class such as "below 2 m" is fuzzy and is reported as such.
  * Everything is computed on the 90 m flood-grid cells (data/flood/flood_grid.npz) so terrain, hazard and observed flooding line up.
  * Slope is judged, not assumed: the script measures the typical height step between neighbouring cells; if it is at the whole-metre
    quantisation of the data, slope on this plain is noise and is not offered as a feature.
  * Distance to river: HydroRIVERS reaches (>= 1 m3/s; "main" = ORD_FLOW <= 4) from local files; only district numbers leave this script.
  * Observed flooding (UNOSAT satellite extents, 10 events) and modelled hazard (JRC) are STATIC susceptibility: never a current flood.

Declared before looking at the results (held-out check): terrain and river distance are judged on the three 2024 events (indices 7-9),
using only what existed before them: elevation, river distance, modelled hazard classes and flooding in the seven earlier events.
Leave-one-division-out logistic models (fixed settings, no search) are compared by ROC-AUC on 90 m land cells observed in 2024
(permanent water excluded); 400,000 cells are drawn at random (seed 7) so the run is fast.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
import sys
import time
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[2]
RAW = ROOT / "data" / "terrain" / "raw"
OUT = ROOT / "data" / "ml" / "district_terrain.json"
HYDRO = ROOT / "data" / "hydro" / "processed"
BASE_URL = "https://copernicus-dem-90m.s3.amazonaws.com"
HELD_OUT_EVENTS = (7, 8, 9)
EARLY_EVENTS = tuple(range(7))
LOW_M = (2, 5, 10)
SUBSAMPLE = 400_000
KX, KY = 111.32 * math.cos(math.radians(23.7)), 110.57     # km per degree at Bangladesh's latitude


def tile_name(lat: int, lon: int) -> str:
    return f"Copernicus_DSM_COG_30_N{lat:02d}_00_E{lon:03d}_00_DEM"


def districts():
    from shapely.geometry import shape
    # The boundary file carries no division: take it from district_static.json (the same 64 pcodes).
    division = {d["pcode"]: d["division"] for d in json.loads((ROOT / "data/ml/district_static.json").read_text())["districts"]}
    return [(f["properties"]["pcode"], f["properties"]["name"], division.get(f["properties"]["pcode"]), shape(f["geometry"]))
            for f in json.loads((ROOT / "data/boundaries/bangladesh_districts.geojson").read_text())["features"]]


def needed_tiles():
    from shapely.geometry import box
    polys = [p for *_, p in districts()]
    return [(lat, lon) for lat in range(20, 28) for lon in range(87, 94) if any(p.intersects(box(lon, lat, lon + 1, lat + 1)) for p in polys)]


def fetch():
    """Download the tiles that are not on disk yet, 6 at a time (the source serves each connection slowly). Resumable."""
    import httpx
    from concurrent.futures import ThreadPoolExecutor
    RAW.mkdir(parents=True, exist_ok=True)
    manifest_file = RAW / "manifest.json"
    manifest = json.loads(manifest_file.read_text()) if manifest_file.exists() else {}
    tiles = [t for t in needed_tiles() if not ((RAW / f"{tile_name(*t)}.tif").exists() and tile_name(*t) in manifest)]
    print(f"{len(needed_tiles())} tiles needed, {len(tiles)} to download", flush=True)

    def one(tile):
        name = tile_name(*tile)
        with httpx.Client(timeout=600, headers={"User-Agent": "Rokkha-research-m06 (local experiment)"}, follow_redirects=True) as http:
            r = http.get(f"{BASE_URL}/{name}/{name}.tif")
        if r.status_code == 404:
            return name, {"status": "absent_at_source (open sea)"}, None
        r.raise_for_status()
        return name, {"status": "ok", "bytes": len(r.content), "sha256": hashlib.sha256(r.content).hexdigest(),
                      "source": f"{BASE_URL}/{name}/{name}.tif", "retrieved": time.strftime("%Y-%m-%d")}, r.content

    with ThreadPoolExecutor(max_workers=6) as pool:
        for name, entry, content in pool.map(one, tiles):
            if content is not None:
                (RAW / f"{name}.tif").write_bytes(content)
            manifest[name] = entry
            manifest_file.write_text(json.dumps(manifest, indent=1))
            print("stored", name, entry.get("bytes"), flush=True)
    print("done:", sum(1 for v in manifest.values() if v["status"] == "ok"), "tiles on disk")


def dem_on_grid(a, c, e, f, h, w):
    """GLO-90 values sampled (nearest) at the centres of the 90 m flood-grid cells. NaN where no tile or no data."""
    import rasterio
    from rasterio.merge import merge
    files = sorted(RAW.glob("*.tif"))
    srcs = [rasterio.open(p) for p in files]
    mosaic, tr = merge(srcs, nodata=-32768)
    for s in srcs:
        s.close()
    z = mosaic[0].astype("float32")
    z[z == -32768] = np.nan
    lons = c + (np.arange(w) + 0.5) * a
    lats = f + (np.arange(h) + 0.5) * e
    cols = np.floor((lons - tr.c) / tr.a).astype(int)
    rows = np.floor((lats - tr.f) / tr.e).astype(int)
    ok_c, ok_r = (cols >= 0) & (cols < z.shape[1]), (rows >= 0) & (rows < z.shape[0])
    out = np.full((h, w), np.nan, dtype="float32")
    out[np.ix_(ok_r, ok_c)] = z[np.ix_(rows[ok_r], cols[ok_c])]
    return out, {"native_pixel_deg": round(tr.a, 7), "tiles": len(files)}


def river_distance_km(a, c, e, f, h, w, main_only):
    """Distance (km) from every grid cell to the nearest river reach; rivers up to 0.3 degrees outside the grid are included."""
    from rasterio.features import rasterize
    from rasterio.transform import Affine
    from scipy import ndimage
    pad = int(0.3 / a)
    tr = Affine(a, 0, c - pad * a, 0, e, f - pad * e)
    H, W = h + 2 * pad, w + 2 * pad
    x0, x1, y0, y1 = c - 0.3, c + w * a + 0.3, f + h * e - 0.3, f + 0.3
    shapes = []
    for line in (HYDRO / "reaches.ndjson").open():
        r = json.loads(line)
        if main_only and r["source"]["ORD_FLOW"] > 4:
            continue
        co = r["geometry"]["coordinates"]
        if any(x0 <= x <= x1 and y0 <= y <= y1 for x, y in co):
            shapes.append((r["geometry"], 1))
    burned = rasterize(shapes, out_shape=(H, W), transform=tr, fill=0, all_touched=True, dtype="uint8")
    dist = ndimage.distance_transform_edt(burned == 0, sampling=(abs(e) * KY, a * KX)).astype("float32")
    return dist[pad:pad + h, pad:pad + w], len(shapes)


def auc(y, s):
    from sklearn.metrics import roc_auc_score
    return round(float(roc_auc_score(y, s)), 3) if 0 < y.sum() < len(y) else None


def analyze():
    from rasterio.features import rasterize
    from rasterio.transform import Affine
    from scipy import ndimage
    from sklearn.linear_model import LogisticRegression
    from sklearn.preprocessing import StandardScaler

    z = np.load(ROOT / "data/flood/flood_grid.npz", allow_pickle=True)
    a, _, c, _, e, f = (float(v) for v in z["transform"])
    obs, fl, hz = z["observed_mask"], z["flooded_mask"], z["hazard"]
    h, w = hz.shape
    meta = districts()
    names = {p: (n, d) for p, n, d, _ in meta}
    index = {p: i + 1 for i, (p, *_rest) in enumerate(meta)}
    tr = Affine(a, 0, c, 0, e, f)
    did = rasterize([(poly, index[p]) for p, _, _, poly in meta], out_shape=(h, w), transform=tr, fill=0, dtype="uint8")
    land = did > 0

    dem, dem_info = dem_on_grid(a, c, e, f, h, w)
    dem[~land] = np.nan
    rd_all, n_all = river_distance_km(a, c, e, f, h, w, False)
    rd_main, n_main = river_distance_km(a, c, e, f, h, w, True)

    # terrain position: height relative to the mean of the surrounding ~5.5 km (61 cells), land only
    m = (land & ~np.isnan(dem)).astype("float32")
    d0 = np.where(m > 0, dem, 0).astype("float32")
    mean_around = ndimage.uniform_filter(d0, size=61, mode="constant") / np.maximum(ndimage.uniform_filter(m, size=61, mode="constant"), 1e-6)
    tpi = np.where(m > 0, dem - mean_around, np.nan)

    # is slope usable here? height step to the right-hand neighbour, land cells
    step = np.abs(dem[:, 1:] - dem[:, :-1])
    step = step[~np.isnan(step)]
    slope_check = {"cells_compared": int(step.size), "median_height_step_m": round(float(np.median(step)), 2),
                   "share_of_steps_0_or_1_m": round(float((step <= 1).mean()), 3), "p95_height_step_m": round(float(np.percentile(step, 95)), 1),
                   "data_is_whole_metres": bool(np.nanmax(np.abs(dem[land] - np.round(dem[land]))) == 0)}
    slope_check["decision"] = ("slope NOT offered: neighbouring cells usually differ by 0 or 1 whole metre, which is the data's own rounding and error, so slope would be noise"
                               if slope_check["share_of_steps_0_or_1_m"] >= 0.8 else "slope step sizes exceed rounding; slope may be examined")

    early_mask, held_mask = sum(1 << k for k in EARLY_EVENTS), sum(1 << k for k in HELD_OUT_EVENTS)
    early_obs, early_fl = (obs & early_mask) > 0, (fl & early_mask) > 0
    held_obs, held_fl = (obs & held_mask) > 0, (fl & held_mask) > 0
    h10, h100, perm = (hz & 7).astype("uint8"), ((hz >> 3) & 7).astype("uint8"), ((hz >> 6) & 1).astype(bool)
    any_obs, any_fl = early_obs | held_obs, early_fl | held_fl

    flat_id = did.ravel()
    order = np.argsort(flat_id, kind="stable")
    bounds = np.searchsorted(flat_id[order], np.arange(1, len(meta) + 2))
    grab = lambda arr, k: arr.ravel()[order[bounds[k]:bounds[k + 1]]]  # noqa: E731

    per = []
    for p, n, dv, _ in meta:
        k = index[p] - 1
        e_d = grab(dem, k)
        valid = ~np.isnan(e_d)
        if valid.sum() < 1000:
            per.append({"pcode": p, "name": n, "note": "too few elevation cells: not summarised"})
            continue
        ev = e_d[valid]
        q = np.percentile(ev, [10, 50, 90])
        t = grab(tpi, k)[valid]
        landv = ~grab(perm, k)[valid]
        ao, af = grab(any_obs, k)[valid], grab(any_fl, k)[valid]
        obs_land = ao & landv
        per.append({
            "pcode": p, "name": n, "division": dv, "cells_90m": int(valid.sum()),
            "elevation_m": {"mean": round(float(ev.mean()), 1), "p10": round(float(q[0]), 1), "median": round(float(q[1]), 1), "p90": round(float(q[2]), 1),
                            "relief_p90_minus_p10": round(float(q[2] - q[0]), 1)},
            "share_at_or_below_m": {str(m_): round(float((ev <= m_).mean()), 3) for m_ in LOW_M},
            "relative_to_5km_surroundings_m": {"median": round(float(np.nanmedian(t)), 2), "share_2m_or_more_below": round(float((t <= -2).mean()), 3)},
            "river_distance_km": {"median_any_reach": round(float(np.median(grab(rd_all, k)[valid])), 1), "median_main_reach": round(float(np.median(grab(rd_main, k)[valid])), 1),
                                  "share_within_2km_of_any_reach": round(float((grab(rd_all, k)[valid] <= 2).mean()), 3),
                                  "share_within_5km_of_a_main_reach": round(float((grab(rd_main, k)[valid] <= 5).mean()), 3)},
            "observed_flooding_in_10_satellite_events": {"observed_land_cells": int(obs_land.sum()), "share_of_observed_land_ever_flooded": None if obs_land.sum() < 1000 else round(float((af & obs_land).sum() / obs_land.sum()), 3),
                                                         "share_of_district_ever_observed": round(float(obs_land.sum() / max(1, landv.sum())), 3)},
            "modelled_hazard_share": {"10yr_any_depth": round(float((grab(h10, k)[valid] > 0).mean()), 3), "100yr_any_depth": round(float((grab(h100, k)[valid] > 0).mean()), 3)},
            "permanent_water_share": round(float(grab(perm, k)[valid].mean()), 3),
        })
    scored = [r for r in per if "elevation_m" in r]
    static = {r["pcode"]: r for r in json.loads((ROOT / "data/ml/district_static.json").read_text())["districts"]}
    d10 = [abs(r["modelled_hazard_share"]["10yr_any_depth"] - static[r["pcode"]]["hazard_share_10yr"]) for r in scored]

    # ---- evidence 1 (descriptive): cells observed in the seven earlier events
    def bins(values, edges, labels, y, base):
        out = []
        for lo, hi, lab in zip(edges[:-1], edges[1:], labels):
            sel = base & (values >= lo) & (values < hi)
            out.append({"bin": lab, "cells": int(sel.sum()), "share_flooded": None if sel.sum() < 1000 else round(float(y[sel].mean()), 3)})
        return out
    valid_cell = land & ~np.isnan(dem) & ~perm
    b_early = valid_cell & early_obs
    ev1 = {"cells": int(b_early.sum()), "event_window": "7 events 2016-2022 (UNOSAT), flooded at least once",
           "by_elevation_m": bins(dem, [-1e9, 2, 5, 10, 20, 1e9], ["<2", "2-5", "5-10", "10-20", ">=20"], early_fl, b_early),
           "by_distance_to_main_reach_km": bins(rd_main, [0, 2, 5, 10, 20, 1e9], ["<2", "2-5", "5-10", "10-20", ">=20"], early_fl, b_early)}

    # ---- evidence 2: held-out 2024 events, leave-one-division-out
    base = valid_cell & held_obs
    rng = np.random.default_rng(7)
    idx = np.flatnonzero(base.ravel())
    n_base = int(idx.size)
    idx = np.sort(rng.choice(idx, size=min(SUBSAMPLE, idx.size), replace=False))
    sel = lambda arr: arr.ravel()[idx]  # noqa: E731
    y = sel(held_fl).astype(int)
    div_names = {i + 1: names[p][1] for i, (p, *_r) in enumerate(meta)}
    division = np.array([div_names[int(i)] for i in sel(did)])
    feats = {"prior_flooding_before_2024": sel(early_fl).astype(float), "hazard_10yr_class": sel(h10).astype(float), "hazard_100yr_class": sel(h100).astype(float),
             "elevation_m": sel(dem).astype(float), "river_distance_main_km": sel(rd_main).astype(float), "relative_to_5km_surroundings_m": sel(tpi).astype(float)}
    lowers_risk = {"elevation_m", "river_distance_main_km", "relative_to_5km_surroundings_m"}
    single = {k: auc(y, -v if k in lowers_risk else v) for k, v in feats.items()}

    def lodo(cols):
        X = np.column_stack([np.log1p(np.clip(feats[c_], 0, None)) if c_ in ("elevation_m", "river_distance_main_km") else feats[c_] for c_ in cols])
        p = np.full(len(y), np.nan)
        for dv in sorted(set(division)):
            te = division == dv
            if y[~te].sum() < 50 or not te.any():
                continue
            sc = StandardScaler().fit(X[~te])
            p[te] = LogisticRegression(C=1.0, max_iter=2000).fit(sc.transform(X[~te]), y[~te]).predict_proba(sc.transform(X[te]))[:, 1]
        ok = ~np.isnan(p)
        return {"roc_auc": auc(y[ok], p[ok]), "cells_scored": int(ok.sum())}
    sets = {"hazard_only": ["hazard_10yr_class", "hazard_100yr_class"],
            "hazard_and_prior_flooding": ["hazard_10yr_class", "hazard_100yr_class", "prior_flooding_before_2024"],
            "plus_elevation": ["hazard_10yr_class", "hazard_100yr_class", "prior_flooding_before_2024", "elevation_m"],
            "plus_elevation_and_river_distance": ["hazard_10yr_class", "hazard_100yr_class", "prior_flooding_before_2024", "elevation_m", "river_distance_main_km"],
            "terrain_only": ["elevation_m", "river_distance_main_km", "relative_to_5km_surroundings_m"]}
    ev2 = {"cells_in_scope": n_base, "cells_used": int(len(y)), "flooded_in_2024_events": int(y.sum()),
           "held_out_events": ["2024-05-cyclone-remal", "2024-06-monsoon", "2024-08-eastern"],
           "single_feature_roc_auc": single, "leave_one_division_out": {k: lodo(v) for k, v in sets.items()}}

    report = {
        "districts": per, "usable_districts": len(scored),
        "grid": {"cells": [h, w], "cell_deg": round(a, 7), "cell_m_approx": 90, **dem_info, "river_reaches_rasterised": {"any": n_all, "main": n_main}},
        "slope_check": slope_check,
        "cross_check_hazard_vs_district_static": {"max_abs_diff_10yr_share": round(max(d10), 3), "median_abs_diff_10yr_share": round(float(np.median(d10)), 3)},
        "evidence_before_2024": ev1, "evidence_held_out_2024": ev2,
        "sources": {
            "elevation": "Copernicus DEM GLO-90 (3 arc-second, ~90 m), AWS Open Data; whole metres; surface model; vertical error several metres. Contains modified Copernicus DEM data (DOI 10.5270/ESA-c5d3d65).",
            "river_distance": "HydroRIVERS v1.0 reaches (>= 1 m3/s; main = ORD_FLOW <= 4), planar km at 23.7 degrees N; derived numbers only",
            "observed_flooding": "UNOSAT satellite flood extents in data/flood/flood_grid.npz (10 events; CC BY-SA), 90 m",
            "hazard": "JRC GloFAS flood hazard maps v2.1.2 (modelled depth classes), data/flood/flood_grid.npz",
        },
        "limits": [
            "The DEM is a surface model with a vertical error of several metres, the same size as the floodplain's relief: classes near 0-5 m are fuzzy.",
            "Observed flooding comes from 10 satellite analyses of known events: it shows where water WAS seen in them, not how often or how deep. A cell never observed is unknown, not dry.",
            "Static susceptibility only: none of this is a current flood, a forecast, or the probability of flooding today.",
            "Distance to river uses HydroRIVERS (>= 1 m3/s): canals, small channels and tidal creeks are absent.",
        ],
    }
    OUT.write_text(json.dumps(report, indent=1, ensure_ascii=False) + "\n")
    print(json.dumps({"slope": slope_check, "hazard_xcheck": report["cross_check_hazard_vs_district_static"], "single": single,
                      "lodo": ev2["leave_one_division_out"], "flooded": ev2["flooded_in_2024_events"], "scope": n_base}, indent=1))
    print(json.dumps(ev1["by_elevation_m"]), json.dumps(ev1["by_distance_to_main_reach_km"]))


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("step", choices=["fetch", "analyze"])
    {"fetch": fetch, "analyze": analyze}[ap.parse_args().step]()
