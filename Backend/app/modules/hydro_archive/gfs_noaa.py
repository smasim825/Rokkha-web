"""
GFS forecast RUNS from the NOAA open-data bucket (noaa-gfs-bdp-pds), kept as provenance records.

Unlike the Open-Meteo path (gfs.py), here the model initialisation time is KNOWN: it is in the object path
(gfs.YYYYMMDD/HH/...) and in every .idx line (d=YYYYMMDDHH). Four times are kept apart, never mixed:

  init_time      the model cycle (00/06/12/18 UTC). From the NOAA path and idx, not from when we downloaded.
  available_at   when NOAA published the file (S3 Last-Modified, about 3.5 h after init). Not proof of the very first
                 publication for old files (a re-upload would change it), so treat it as the best available bound.
  retrieved_at   when WE downloaded it. May be months after init (backfill).
  valid_time     init_time + lead (the end of the accumulation window for APCP).

A run may be used for a forecast issued at time T only if available_at <= T. Retrieval time is irrelevant for that
(a backfilled run was still public at available_at), and init_time alone is not enough (the run was not out yet).

APCP is NOT a single 3-hourly series: each lead holds an interval window (3 h at f003, then 6 h windows) and a running
total from 0 h, both labelled APCP:surface. They are told apart by their window, never by position.
"""

import re
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime

STREAM = "gfs_noaa_runs"
LOG = "gfs_noaa_archive"
MODEL = "NOAA NCEP GFS"
RESOLUTION = "0.25 degree"
SOURCE_BUCKET = "https://noaa-gfs-bdp-pds.s3.amazonaws.com/"
UNITS = {"APCP": "kg m-2 (= mm of water)", "TMP": "K"}
EXPECTED_LEADS = list(range(3, 121, 3))
GRID = {"ny": 721, "nx": 1440}

_IDX = re.compile(r"^(\d+):(\d+):d=(\d{10}):([A-Z0-9]+):([^:]*):([^:]*):")


def utc(value: datetime) -> datetime:
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)


def parse_time(text: str) -> datetime:
    return utc(datetime.fromisoformat(text.replace("Z", "+00:00")))


def parse_idx_line(line: str) -> dict:
    """One .idx line -> message facts. Raises ValueError for a line that is not understood (never guesses)."""
    m = _IDX.match(line.strip())
    if not m:
        raise ValueError(f"unrecognised idx line: {line!r}")
    number, start, init, variable, level, step = m.groups()
    out = {"message_no": int(number), "byte_start": int(start), "init_time": datetime.strptime(init, "%Y%m%d%H").replace(tzinfo=timezone.utc),
           "variable": variable, "level": level, "step_text": step, "window_start_h": None, "window_end_h": None, "lead_hours": None, "kind": None}
    a = re.fullmatch(r"(\d+) hour fcst", step)
    w = re.fullmatch(r"(\d+)-(\d+) hour (acc|ave|max|min) fcst", step)
    d = re.fullmatch(r"(\d+)-(\d+) day (acc|ave|max|min) fcst", step)
    if a:
        out.update(lead_hours=int(a.group(1)), kind="instant")
    elif w:
        out.update(window_start_h=int(w.group(1)), window_end_h=int(w.group(2)), lead_hours=int(w.group(2)), kind=w.group(3))
    elif d:                                                           # "0-5 day acc fcst" is a window in days
        out.update(window_start_h=int(d.group(1)) * 24, window_end_h=int(d.group(2)) * 24, kind=d.group(3))
    else:
        raise ValueError(f"unrecognised step text {step!r}")
    return out


def classify_apcp(msg: dict) -> str:
    """interval = a window ending at the lead and starting after 0 (or 0-3 at f003), cumulative = 0..N, other = anything else."""
    if msg["variable"] != "APCP" or msg["window_end_h"] is None:
        return "other"
    if msg["lead_hours"] is None:
        return "other"
    if msg["window_start_h"] == 0 and msg["window_end_h"] == msg["lead_hours"] and msg["lead_hours"] > 6:
        return "cumulative"
    if msg["window_start_h"] == 0 and msg["lead_hours"] in (3, 6):    # at f003/f006 the interval and the total coincide
        return "interval_equals_cumulative"
    return "interval"


def run_record(sidecar: dict, source_name: str = "") -> dict:
    """Provenance record for one archived run, built from the sidecar written by the fetch script. Nothing is invented."""
    messages = [dict(parse_idx_line(m["idx_line"]), s3_key=m["key"], byte_end=m["byte_end"], s3_last_modified=m.get("s3_last_modified")) for m in sidecar["messages"]]
    inits = {m["init_time"] for m in messages}
    stated = parse_time(sidecar["forecast_issue_time_utc"])
    modified = [parse_time(parsedate_to_datetime(m["s3_last_modified"]).isoformat()) for m in messages if m.get("s3_last_modified")]
    init = stated
    flags = []
    if inits != {stated}:
        flags.append("INIT_TIME_CONFLICT")                            # sidecar and idx disagree: keep both, trust neither silently
    keys = {m["s3_key"] for m in messages}
    for m in messages:
        lead = re.search(r"\.f(\d{3})$", m["s3_key"])                  # the lead is also in the object name: it is authoritative
        if lead:
            if m["lead_hours"] is not None and m["lead_hours"] != int(lead.group(1)):
                flags.append("LEAD_CONFLICT")
            m["lead_hours"] = int(lead.group(1))
        m["init_time"] = m["init_time"].isoformat()
        m["valid_time"] = (init + timedelta(hours=m["lead_hours"])).isoformat() if m["lead_hours"] is not None else None
        m["apcp_window_class"] = classify_apcp({**m, "init_time": None}) if m["variable"] == "APCP" else None
        m["units"] = UNITS.get(m["variable"])
    cycle = f"t{init.hour:02d}z"
    return {
        "_id": f"gfs-run|{init.strftime('%Y%m%dT%H')}Z|{sidecar['sha256'][:16]}",
        "model": MODEL, "model_version": None, "resolution": RESOLUTION, "grid": GRID, "kind": "weather_forecast",
        "init_time": init.isoformat(), "cycle": cycle, "model_version_note": "not reported by the source; do not assume",
        "available_at": max(modified).isoformat() if modified else None,
        "available_at_basis": "max S3 Last-Modified over the extracted objects" if modified else None,
        "retrieval_started_at": sidecar.get("retrieval_started_utc"), "retrieval_finished_at": sidecar.get("retrieval_finished_utc"),
        "file": sidecar["file"], "file_sha256": sidecar["sha256"], "file_size_bytes": sidecar["size_bytes"],
        "source": SOURCE_BUCKET, "source_objects": sorted(keys), "variables": sorted({m["variable"] for m in messages}),
        "leads_hours": sorted({m["lead_hours"] for m in messages if m["lead_hours"] is not None}),
        "units": {v: UNITS.get(v) for v in sorted({m["variable"] for m in messages})},
        "messages": messages, "quality_flags": flags, "note": sidecar.get("note"), "source_sidecar": source_name or None,
    }


def check_run(record: dict, file_path=None) -> list[dict]:
    """Findings for one run record. Never edits it."""
    issues = []

    def add(code, severity, detail):
        issues.append({"code": code, "severity": severity, "detail": detail})

    if "LEAD_CONFLICT" in record["quality_flags"]:
        add("LEAD_CONFLICT", "error", "idx step text and object name disagree")
    if "INIT_TIME_CONFLICT" in record["quality_flags"]:
        add("INIT_TIME_CONFLICT", "error", "sidecar issue time differs from the idx d= time")
    init = parse_time(record["init_time"])
    if init.hour not in (0, 6, 12, 18):
        add("CYCLE_UNEXPECTED", "error", f"init hour {init.hour}")
    if record["available_at"] is None:
        add("AVAILABILITY_UNKNOWN", "warning", "no S3 Last-Modified recorded; the run cannot be used as-of any time")
    else:
        lag = parse_time(record["available_at"]) - init
        if lag < timedelta(hours=1) or lag > timedelta(hours=12):
            add("AVAILABILITY_LAG_UNUSUAL", "warning", f"{lag}")
        started = record.get("retrieval_started_at")
        if started and parse_time(started) < parse_time(record["available_at"]):
            add("RETRIEVED_BEFORE_AVAILABLE", "error", "retrieval earlier than publication: clock or metadata error")
    missing = sorted(set(EXPECTED_LEADS) - set(record["leads_hours"]))
    if missing:
        add("LEADS_MISSING", "error", f"{missing}")
    for v in ("APCP", "TMP"):
        if v not in record["variables"]:
            add("VARIABLE_MISSING", "error", v)
    for v, unit in record["units"].items():
        if unit != UNITS.get(v):
            add("UNEXPECTED_UNIT", "error", f"{v}: {unit}")
    apcp = [m for m in record["messages"] if m["variable"] == "APCP"]
    per_lead = {}
    for m in apcp:
        per_lead.setdefault(m["lead_hours"], []).append(m)
    if any(len(v) != 2 for v in per_lead.values()):
        add("APCP_WINDOW_COUNT_UNEXPECTED", "warning", "expected an interval window and a cumulative window at every lead")
    if any(m["step_text"].endswith("day acc fcst") for m in apcp):
        add("APCP_DAY_LABEL_PRESENT", "info", "the 120 h running total is labelled '0-5 day', not '0-120 hour'; it equals the 0-120 h total")
    if file_path is not None:
        from pathlib import Path
        p = Path(file_path)
        if not p.exists():
            add("FILE_ABSENT", "warning", "the GRIB file is not on this machine; only the sidecar was checked")
        else:
            import hashlib
            h = hashlib.sha256()
            with open(p, "rb") as f:
                for chunk in iter(lambda: f.read(1 << 20), b""):
                    h.update(chunk)
            if p.stat().st_size != record["file_size_bytes"]:
                add("PARTIAL_OR_WRONG_SIZE", "error", f"{p.stat().st_size} vs {record['file_size_bytes']}")
            if h.hexdigest() != record["file_sha256"]:
                add("CHECKSUM_MISMATCH", "error", "file does not match its sidecar")
    return issues


def usable_runs_as_of(runs: list[dict], issue_time: datetime) -> list[dict]:
    """Runs a forecaster could really have held at `issue_time`: already published, and no run with unknown availability."""
    t = utc(issue_time)
    return [r for r in runs if r["available_at"] and parse_time(r["available_at"]) <= t and "INIT_TIME_CONFLICT" not in r["quality_flags"]]


def latest_run_as_of(runs: list[dict], issue_time: datetime) -> dict | None:
    usable = usable_runs_as_of(runs, issue_time)
    return max(usable, key=lambda r: parse_time(r["init_time"]), default=None)


def archive_runs(records: list[dict], sink, now: datetime | None = None) -> dict:
    """Append run records not archived yet. A different checksum for the same init time is a separate record, never an overwrite."""
    now = utc(now or datetime.now(timezone.utc))
    # Bounded lookups (TASK 07): only the ids and init times of THIS run are queried, over the whole history.
    seen = sink.existing_ids(STREAM, [r["_id"] for r in records])
    new = [r for r in records if r["_id"] not in seen]
    earlier_inits = {parse_time(x["init_time"]) for x in sink.find(STREAM, {"init_time": {"$in": sorted({r["init_time"] for r in new})}},
                                                                    fields=["init_time"])} if new else set()
    written = 0
    for r in new:
        written += sink.append(STREAM, r["_id"].replace("|", "_"), [r])
    same_init_different_file = sorted({r["init_time"] for r in new if parse_time(r["init_time"]) in earlier_inits})
    result = {"status": "ok", "fetched_at": now.isoformat(), "seen": len(records), "new": written, "already_archived": len(records) - len(new),
              "init_times_with_more_than_one_file": same_init_different_file}
    sink.log(LOG, result)
    return result


def json_loads(text):
    import json
    return json.loads(text)
