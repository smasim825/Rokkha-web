"""
Physical river-monitoring stations and their observations: record types, parsing and checks.

Pure code: no database, no network. It exists so that real gauge records can be stored without ever being
confused with modelled data.

Record classes that must never be merged:
    physical_gauge           a real station run by an institution (FFWC/BWDB, CWC): measured values
    modelled_discharge_cell  a model grid cell (GloFAS), see data/ingestion/sites.json: modelled values

Observation kinds that must never be merged: observed | forecast | modelled.

Nothing here converts water level to discharge or the reverse. Values keep the source unit.
"""

import re
from datetime import date, datetime, timedelta, timezone

PHYSICAL_GAUGE = "physical_gauge"
MODELLED_CELL = "modelled_discharge_cell"

VARIABLES = {
    # variable: allowed source units
    "water_level": {"mMSL"},          # metres above mean sea level (FFWC)
    "discharge": {"m3/s"},
}
KINDS = {"observed", "forecast", "modelled"}
SOURCE_UTC_OFFSET_HOURS = 6           # FFWC pages show Bangladesh time, but do not say so: ASSUMED, recorded as such
MAX_AGE_OBSERVED = timedelta(days=2)  # older than this is "stale"


class SourceFormatError(ValueError):
    pass


def slug(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")


def strip_cells(row_html: str) -> list[str]:
    cells = re.findall(r"<td[^>]*>(.*?)</td>", row_html, flags=re.S | re.I)
    return [re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", c)).strip() for c in cells]


def parse_ffwc_water_level_table(html: str, kind: str) -> dict:
    """
    Parse the public FFWC table ("TABLE OF OBSERVED WATER LEVELS" or "... FORECAST WATER LEVELS").

    Returns {"table_date", "columns", "stations": [{basin, river, station, danger_level_mmsl, values: {col: raw}}]}.
    Raises SourceFormatError when the page does not look like the table (so a layout change cannot be
    silently read as data). Raw cell text is kept; nothing is interpreted here.
    """
    if kind not in ("observed", "forecast"):
        raise ValueError("kind must be observed or forecast")
    title = re.search(r"TABLE OF (OBSERVED|FORECAST) WATER LEVELS\s*:\s*(\d{2})-(\d{2})-(\d{4})", html, flags=re.I)
    if not title or title.group(1).lower() != kind:
        raise SourceFormatError("page title does not match the expected FFWC table")
    table_date = date(int(title.group(4)), int(title.group(3)), int(title.group(2)))

    rows = [strip_cells(r) for r in re.findall(r"<tr[^>]*>(.*?)</tr>", html, flags=re.S | re.I)]
    header_days = []
    for cells in rows:
        days = [c for c in cells if re.fullmatch(r"\d{2}-\d{2}", c)]
        if days and cells and cells[0].lower().startswith("river"):
            header_days = days
            break
    if not header_days:
        raise SourceFormatError("no date columns found")

    basin, stations = None, []
    for cells in rows:
        if len(cells) == 1 and cells[0].lower().endswith("basin"):
            basin = cells[0]
            continue
        if len(cells) >= 4 and basin and re.fullmatch(r"-?\d+(\.\d+)?", cells[2]):
            stations.append({"basin": basin, "river": cells[0], "station": cells[1],
                             "danger_level_mmsl": float(cells[2]), "values": cells[3:]})
    if not stations:
        raise SourceFormatError("no station rows found")
    width = len(header_days) if kind == "observed" else None
    for s in stations:
        if width and len(s["values"]) != width:
            raise SourceFormatError(f"{s['station']}: expected {width} value columns, got {len(s['values'])}")
    return {"table_date": table_date.isoformat(), "columns": header_days, "stations": stations}


def column_timestamp(table_date: str, column: str, hour: int = 6) -> datetime:
    """'12-12' in a table dated 2026-12-13 is 2026-12-12 06:00 source time -> UTC (offset ASSUMED)."""
    day, month = (int(x) for x in column.split("-"))
    table = date.fromisoformat(table_date)
    year = table.year if (month, day) <= (table.month, table.day) else table.year - 1
    local = datetime(year, month, day, hour, 0, tzinfo=timezone(timedelta(hours=SOURCE_UTC_OFFSET_HOURS)))
    return local.astimezone(timezone.utc)


def physical_station_record(parsed_station: dict, source_url: str, table_date: str, institution="FFWC / BWDB") -> dict:
    """A physical gauge identified only by what the page shows. No id, no coordinates: none are published there."""
    key = f"ffwc-name:{slug(parsed_station['station'])}"
    return {
        "_id": key,
        "record_class": PHYSICAL_GAUGE,
        "institution": institution,
        "official_station_id": None,
        "official_station_id_note": "The public FFWC page lists station names only. The FFWC API and the BWDB hydrology "
                                     "portal need registration; no official ID has been seen.",
        "internal_key_note": "'ffwc-name:...' is Rokkha's own key built from the station name. It is not an official identifier.",
        "name": parsed_station["station"],
        "river": parsed_station["river"],
        "basin": parsed_station["basin"],
        "danger_level": {"value": parsed_station["danger_level_mmsl"], "unit": "mMSL", "source": "FFWC public table"},
        "location": None,
        "location_note": "No official coordinates available. A location must not be guessed from the name.",
        "variables_seen": ["water_level"],
        "source": {"url": source_url, "table_date": table_date},
        "reach_association": {"evidence_status": "MISSING", "reason": "no official coordinates", "hyriv_id": None},
    }


def normalise_observation(station_key: str, variable: str, value_raw, unit: str, observed_at: datetime,
                          kind: str, source: str, source_url: str, fetched_at: datetime) -> dict:
    """One observation with the source value, its unit, an explicit quality flag, and a unique _id."""
    if kind not in KINDS:
        raise ValueError(f"kind must be one of {sorted(KINDS)}")
    if variable not in VARIABLES:
        raise ValueError(f"unknown variable {variable!r}")
    if unit not in VARIABLES[variable]:
        raise ValueError(f"unit {unit!r} is not valid for {variable}")
    if observed_at.tzinfo is None or observed_at.utcoffset() is None:
        raise ValueError("observed_at must carry a time zone")
    observed_utc = observed_at.astimezone(timezone.utc)
    flags, value = [], None
    text = str(value_raw).strip()
    if text in ("", "-", "--", "NA", "N/A", "null"):
        flags.append("MISSING")
    else:
        try:
            value = float(text)
        except ValueError:
            flags.append("UNPARSEABLE")
        else:
            if value == 0.0 and variable == "water_level":
                # FFWC tables print 0.00 for stations that did not report: not a measurement of zero.
                flags.append("SUSPECT_ZERO")
                value = None
            elif value < 0 and variable == "discharge":
                flags.append("NEGATIVE_DISCHARGE")
                value = None
            elif value < 0:
                flags.append("NEGATIVE_LEVEL_CHECK")   # can be valid near the coast: kept, but flagged
    return {
        "_id": f"{station_key}|{variable}|{kind}|{observed_utc.strftime('%Y%m%dT%H%MZ')}|{source}",
        "station_key": station_key, "variable": variable, "kind": kind,
        "value": value, "value_raw": text, "unit": unit,
        "observed_at": observed_utc, "fetched_at": fetched_at.astimezone(timezone.utc),
        "source": source, "source_url": source_url,
        "timezone_note": f"source time assumed UTC+{SOURCE_UTC_OFFSET_HOURS}; the page does not state it",
        "quality_flags": flags,
    }


def freshness(observed_at: datetime, now: datetime, max_age: timedelta = MAX_AGE_OBSERVED) -> str:
    return "stale" if now - observed_at > max_age else "fresh"


def check_series(observations: list[dict]) -> dict:
    """Problems in a list of observations of one station and variable: duplicates, disorder, missing."""
    ids = [o["_id"] for o in observations]
    times = [o["observed_at"] for o in observations]
    return {
        "duplicate_ids": sorted({i for i in ids if ids.count(i) > 1}),
        "out_of_order": any(b < a for a, b in zip(times, times[1:])),
        "missing": sum(1 for o in observations if o["value"] is None),
        "flagged": sum(1 for o in observations if o["quality_flags"]),
    }


def associate_station_to_reach(station: dict, candidate_reaches: list[dict], manual_review: dict | None = None) -> dict:
    """
    Evidence for station -> reach. Distance and flow size give a CANDIDATE at best.
    VERIFIED needs official coordinates AND a recorded human review (who, when, what was checked), because
    HydroRIVERS has no river names that could confirm the station is on that river.
    """
    if not station.get("location"):
        return {"evidence_status": "MISSING", "reason": "no official coordinates", "hyriv_id": None}
    if not candidate_reaches:
        return {"evidence_status": "UNVERIFIED", "reason": "no reach within the search radius", "hyriv_id": None}
    best = min(candidate_reaches, key=lambda c: c["distance_km"])
    result = {"evidence_status": "CANDIDATE", "hyriv_id": best["hyriv_id"], "distance_km": best["distance_km"],
              "method": "official coordinates snapped to the nearest HydroRIVERS reach; distance is not proof"}
    if manual_review and all(manual_review.get(k) for k in ("reviewer", "date", "checked")):
        result.update({"evidence_status": "VERIFIED", "manual_review": manual_review})
    return result
