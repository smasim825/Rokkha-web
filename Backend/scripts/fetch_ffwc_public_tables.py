"""
Read the two PUBLIC FFWC water-level tables and turn them into station and observation records (files only).

    http://old.ffwc.gov.bd/ffwc_charts/waterlevelobs.php      observed water levels and danger levels
    http://old.ffwc.gov.bd/ffwc_charts/waterlevelfcast.php    forecast table (saved raw; NOT interpreted, see below)

These are ordinary public pages (no login, no key). The FFWC API at api.ffwc.gov.bd and the BWDB hydrology
portal need registration and are NOT used here. No credentials are used or bypassed.

Writes only under data/hydro/raw/ffwc/<date>/ and data/hydro/processed/ (both git-ignored). Writes to no
database. Not part of daily_update.py: nothing runs this automatically.

The forecast table's extra column and its forecast dates are not explained on the page, so forecasts are
kept as raw HTML and are not converted to observations.

Usage (from the Backend folder):  python scripts/fetch_ffwc_public_tables.py
"""

import hashlib
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

import httpx

BACKEND = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND))

from app.modules.hydro import stations as S  # noqa: E402

OBSERVED_URL = "http://old.ffwc.gov.bd/ffwc_charts/waterlevelobs.php"
FORECAST_URL = "http://old.ffwc.gov.bd/ffwc_charts/waterlevelfcast.php"
RAW = BACKEND / "data" / "hydro" / "raw" / "ffwc"
OUT = BACKEND / "data" / "hydro" / "processed"


def build(observed_html: str, source_url: str, fetched_at: datetime) -> tuple[list[dict], list[dict], dict]:
    parsed = S.parse_ffwc_water_level_table(observed_html, "observed")
    stations, observations = [], []
    for row in parsed["stations"]:
        record = S.physical_station_record(row, source_url, parsed["table_date"])
        stations.append(record)
        for column, raw in zip(parsed["columns"], row["values"]):
            observations.append(S.normalise_observation(
                record["_id"], "water_level", raw, "mMSL", S.column_timestamp(parsed["table_date"], column),
                "observed", "ffwc-public-table", source_url, fetched_at))
    ids = [s["_id"] for s in stations]
    if len(ids) != len(set(ids)):
        raise S.SourceFormatError("two stations share a name: keys would collide")
    summary = {
        "table_date": parsed["table_date"], "stations": len(stations), "observations": len(observations),
        "observations_with_value": sum(1 for o in observations if o["value"] is not None),
        "suspect_zero": sum(1 for o in observations if "SUSPECT_ZERO" in o["quality_flags"]),
    }
    return stations, observations, summary


def main():
    now = datetime.now(timezone.utc)
    folder = RAW / now.strftime("%Y-%m-%d")
    folder.mkdir(parents=True, exist_ok=True)
    OUT.mkdir(parents=True, exist_ok=True)
    headers = {"User-Agent": "rokkha-source-check/1.0 (read-only, occasional)"}
    with httpx.Client(timeout=30, headers=headers, follow_redirects=True) as client:
        pages = {name: client.get(url) for name, url in (("observed", OBSERVED_URL), ("forecast", FORECAST_URL))}
    manifest = {"fetched_at": now.isoformat(), "pages": {}}
    for name, response in pages.items():
        response.raise_for_status()
        (folder / f"{name}.html").write_bytes(response.content)
        manifest["pages"][name] = {"url": str(response.url), "bytes": len(response.content),
                                   "sha256": hashlib.sha256(response.content).hexdigest()}
    stations, observations, summary = build(pages["observed"].text, OBSERVED_URL, now)
    (OUT / "physical_stations_ffwc.json").write_text(json.dumps(stations, indent=1), encoding="utf-8")
    (OUT / "observations_ffwc.json").write_text(json.dumps(observations, indent=1, default=str), encoding="utf-8")
    manifest["summary"] = summary
    (OUT / "physical_stations_manifest.json").write_text(json.dumps(manifest, indent=1), encoding="utf-8")
    print(json.dumps(summary))


if __name__ == "__main__":
    main()
