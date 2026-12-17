"""M05: fetch archived rainfall FORECASTS (Open-Meteo Previous Runs API) into an isolated LOCAL collection.

What the archive really is (verified against the official docs and by probing, 16 Dec 2026):
- `precipitation_previous_dayN` is "the value predicted N x 24 h before valid time". The API returns no run
  initialisation timestamp, so the initialisation time is NOT stored (it is None); only the nominal lead
  (24 x N hours) and the latest possible run time (valid time minus the lead) are stored, both labelled as derived.
- The Historical Forecast API (stitched first hours of every run) is NOT an issue-time forecast and is never used.
- ECMWF IFS precipitation offsets exist from early Feb 2024 (nothing before); GFS from late Jan 2024.

Safety: writes only to collection `rain_forecast_archive` (+ `rain_forecast_archive_pieces`) of the LOCAL
database; refuses any other host or database. Never touches existing collections. No credentials are used.
"""

import argparse
import json
import sys
import time
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import httpx
from pymongo import MongoClient, ReplaceOne

BACKEND = Path(__file__).resolve().parents[2]
SITES = BACKEND / "data" / "ingestion" / "sites.json"
LOCAL_URI = "mongodb://127.0.0.1:27018"
LOCAL_DB = "rokkha_p3_journey"
COLLECTION = "rain_forecast_archive"
PIECES = "rain_forecast_archive_pieces"

ENDPOINT = "https://previous-runs-api.open-meteo.com/v1/forecast"
MODEL = "ecmwf_ifs025"
OFFSETS = (2, 3, 4, 5, 6, 7)          # previous_day2..7: lead k uses k+1 (and k+2 for the conservative variant)
SEASONS = (("2024-03-30", "2024-11-30"), ("2025-03-30", "2025-11-30"))
PROCESSING_VERSION = "m05-1"
SAMPLE = ("BD3026", "BD6091", "BD1004")   # Dhaka, Sylhet, Barguna (checked against sites.json at run time)
USER_AGENT = "Rokkha-research-m05 (local experiment)"
CALLS_PER_PIECE_CAP = 6


def local_db():
    client = MongoClient(LOCAL_URI, serverSelectionTimeoutMS=4000)
    host, port = client.address
    assert host in ("127.0.0.1", "localhost") and port == 27018, "M05 writes only to the local database"
    return client[LOCAL_DB]


def load_sites():
    sites = [s for s in json.loads(SITES.read_text())["sites"] if s["kind"] == "district"]
    assert len(sites) == 64, len(sites)
    return sorted(sites, key=lambda s: s["district_pcode"])


def estimate_calls(n_locations: int, days: int, variables: int) -> float:
    # Open-Meteo counts > 14 days and > 10 variables per location as several (fractional) calls.
    return n_locations * max(1.0, days / 14) * max(1.0, variables / 10)


def validate(payload, sites, a: date, b: date):
    """Return (rows, problems). Missing is kept as None, never as zero."""
    problems, rows = [], []
    items = payload if isinstance(payload, list) else [payload]
    if len(items) != len(sites):
        return [], [f"expected {len(sites)} locations, got {len(items)}"]
    days = (b - a).days + 1
    for site, item in zip(sites, items):
        h = item.get("hourly") or {}
        units = item.get("hourly_units") or {}
        times = h.get("time") or []
        if len(times) != days * 24:
            problems.append(f"{site['site_id']}: {len(times)} hours, expected {days * 24}")
            continue
        if item.get("timezone") != "GMT" and item.get("utc_offset_seconds") != 0:
            problems.append(f"{site['site_id']}: response not in UTC")
            continue
        for n in OFFSETS:
            key = f"precipitation_previous_day{n}"
            values = h.get(key)
            if values is None or len(values) != len(times):
                problems.append(f"{site['site_id']}: {key} absent")
                continue
            if units.get(key) != "mm":
                problems.append(f"{site['site_id']}: unit {units.get(key)!r} for {key}")
                continue
            bad = [v for v in values if v is not None and (not isinstance(v, (int, float)) or v < 0 or v > 400)]
            if bad:
                problems.append(f"{site['site_id']}: {len(bad)} implausible values in {key}")
                continue
            rows.append((site, n, times, values, item))
    return rows, problems


def documents(rows, retrieved_at, run_id, a: date, b: date):
    docs = []
    for site, n, times, values, item in rows:
        for i in range(0, len(times), 24):
            day = times[i][:10]
            hourly = values[i:i + 24]
            complete = all(v is not None for v in hourly)
            valid_day = datetime.fromisoformat(day)
            flags = [] if complete else ["incomplete_day"]
            docs.append({
                "site_id": site["site_id"], "district_pcode": site["district_pcode"],
                "valid_date": valid_day, "offset_days": n, "model": MODEL,
                "provider": "Open-Meteo Previous Runs API", "endpoint": ENDPOINT,
                "variable": f"precipitation_previous_day{n}", "unit": "mm", "timezone": "UTC",
                "requested_location": {"type": "Point", "coordinates": site["location"]["coordinates"]},
                "grid_location": {"type": "Point", "coordinates": [item.get("longitude"), item.get("latitude")]},
                "nominal_lead_hours": 24 * n,
                "forecast_init_utc": None,
                "forecast_init_note": "not returned by the API; the run was issued no later than valid time minus the nominal lead",
                "latest_possible_run_for_hour": [
                    (datetime.fromisoformat(t) - timedelta(hours=24 * n)).isoformat() for t in times[i:i + 24]
                ],
                "hourly_mm": hourly,
                "daily_mm_00_23_utc": round(sum(hourly), 3) if complete else None,
                "daily_statistic": "sum of the 24 hourly values labelled 00:00-23:00 UTC of the valid date",
                "retrieved_at": retrieved_at, "run_id": run_id, "processing_version": PROCESSING_VERSION,
                "validation": {"status": "ok" if complete else "incomplete", "flags": flags},
            })
    return docs


def fetch(client: httpx.Client, sites, a: date, b: date):
    params = {
        "latitude": ",".join(str(s["location"]["coordinates"][1]) for s in sites),
        "longitude": ",".join(str(s["location"]["coordinates"][0]) for s in sites),
        "hourly": ",".join(f"precipitation_previous_day{n}" for n in OFFSETS),
        "models": MODEL, "timezone": "UTC", "start_date": a.isoformat(), "end_date": b.isoformat(),
    }
    problem = ""
    for attempt in range(4):
        try:
            r = client.get(ENDPOINT, params=params)
        except httpx.TransportError as e:
            problem = type(e).__name__
            time.sleep(10 * (attempt + 1))
            continue
        if r.status_code == 200:
            return r.json()
        text = r.text[:200]
        if r.status_code == 429 or "limit" in text.lower():
            # An hourly/minutely limit clears; a daily limit does not: stop and let the run be resumed later.
            if "daily" in text.lower():
                raise SystemExit("daily API limit reached: stop here and resume tomorrow (stored pieces are kept)")
            time.sleep(90 * (attempt + 1))
            problem = f"HTTP {r.status_code}"
            continue
        raise SystemExit(f"API refused the request: HTTP {r.status_code} {text}")
    raise SystemExit(f"API failed after retries: {problem}")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--sample", action="store_true", help="3 districts only")
    ap.add_argument("--estimate", action="store_true", help="print the call estimate and stop")
    ap.add_argument("--chunk", type=int, default=8, help="locations per request")
    ap.add_argument("--max-calls", type=float, default=3200.0)
    args = ap.parse_args()

    sites = load_sites()
    if args.sample:
        sites = [s for s in sites if s["district_pcode"] in SAMPLE]
        assert len(sites) == 3, [s["district_pcode"] for s in sites]
    seasons = [(date.fromisoformat(a), date.fromisoformat(b)) for a, b in SEASONS]
    total = sum(estimate_calls(len(sites), (b - a).days + 1, len(OFFSETS)) for a, b in seasons)
    print(f"locations {len(sites)}, variables {len(OFFSETS)}, estimated API calls {total:.0f}")
    if args.estimate:
        return

    db = local_db()
    col, pieces = db[COLLECTION], db[PIECES]
    col.create_index([("site_id", 1), ("valid_date", 1), ("offset_days", 1), ("model", 1)], unique=True)
    pieces.create_index([("key", 1)], unique=True)
    spent = 0.0
    run_id = f"m05-{datetime.now(timezone.utc):%Y%m%dT%H%M%S}"
    with httpx.Client(timeout=120, headers={"User-Agent": USER_AGENT}) as client:
        for a, b in seasons:
            for i in range(0, len(sites), args.chunk):
                group = sites[i:i + args.chunk]
                key = f"{MODEL}|{a}|{b}|{','.join(s['district_pcode'] for s in group)}"
                if pieces.find_one({"key": key, "status": "stored"}):
                    continue
                cost = estimate_calls(len(group), (b - a).days + 1, len(OFFSETS))
                if spent + cost > args.max_calls:
                    print(f"call budget of {args.max_calls:.0f} reached; resume later")
                    return
                payload = fetch(client, group, a, b)
                spent += cost
                rows, problems = validate(payload, group, a, b)
                now = datetime.now(timezone.utc).replace(tzinfo=None)
                docs = documents(rows, now, run_id, a, b)
                if docs:
                    col.bulk_write([ReplaceOne({k: d[k] for k in ("site_id", "valid_date", "offset_days", "model")}, d, upsert=True) for d in docs])
                pieces.replace_one({"key": key}, {
                    "key": key, "status": "stored" if not problems else "stored_with_problems", "problems": problems,
                    "documents": len(docs), "estimated_calls": cost, "retrieved_at": now, "run_id": run_id,
                }, upsert=True)
                print(f"{key[:60]}… docs {len(docs)} problems {len(problems)} spent {spent:.0f}", flush=True)
                time.sleep(max(2.0, cost / 400 * 60))   # stay under ~400 weighted calls a minute (limit 600)
    print("done; estimated calls spent this session:", round(spent))


if __name__ == "__main__":
    sys.exit(main())
