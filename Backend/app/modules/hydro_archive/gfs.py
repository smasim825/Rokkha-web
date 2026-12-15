"""
Archive of GFS hourly rain-forecast VINTAGES (what was forecast, when we fetched it).

What the source tells us: the Open-Meteo GFS API returns the latest model run and does not report the run's
initialisation time. So each vintage is identified by `fetched_at` (when we obtained it): a forecast was certainly
available by then. `lead_hours = valid_time - fetched_at` is therefore a conservative lead time, and
`model_run_time` is stored as null. A true run time would need another source.

Never substitute ERA5 for these: they are forecasts, kept as issued. Records are append-only, key
site | fetched_at | valid_time.
"""

import hashlib
from datetime import datetime, timedelta, timezone

STREAM = "gfs_forecast_vintages"
LOG = "gfs_archive"
SOURCE = "GFS (NOAA NCEP) via Open-Meteo GFS API"


def utc(value: datetime) -> datetime:
    """A time with a zone. A naive datetime from the database is UTC (the app stores UTC), never the local zone."""
    return value.replace(tzinfo=timezone.utc) if value.tzinfo is None else value.astimezone(timezone.utc)


def record(site_id, fetched_at: datetime, valid_time: datetime, mm, grid_location=None, run_id=None) -> dict:
    """
    An hour that ended before the fetch (lead <= 0) came in the same response but was already past when we fetched
    it, so it is not a forecast of the future. It is kept (nothing is dropped) and flagged `before_fetch`;
    use `forecast_records()` for training or scoring.
    """
    fetched_at, valid_time = utc(fetched_at), utc(valid_time)
    return {
        "_id": f"{site_id}|{fetched_at.strftime('%Y%m%dT%H%M%S%fZ')}|{valid_time.strftime('%Y%m%dT%H%MZ')}",
        "site_id": site_id, "fetched_at": fetched_at, "valid_time": valid_time,
        "lead_hours": (valid_time - fetched_at).total_seconds() / 3600.0,
        "precipitation_mm": mm, "missing": mm is None, "unit": "mm", "accumulation": "1 h, the hour ending at valid_time",
        "before_fetch": valid_time <= fetched_at, "kind": "forecast", "source": SOURCE, "model_run_time": None,
        "issue_time_basis": "fetched_at (the API does not report the model run time)",
        "grid_location": grid_location, "source_run_id": run_id,
    }


def forecast_records(archive: list[dict]) -> list[dict]:
    """Only the hours that were still in the future when fetched."""
    return [r for r in archive if not r.get("before_fetch", r["lead_hours"] <= 0)]


def from_stored_documents(docs: list[dict]) -> list[dict]:
    """Convert documents of the app's rain_forecast_hourly collection into archive records."""
    return [record(d["site_id"], d["fetched_at"], d["valid_time"], d.get("precipitation_mm"), d.get("grid_location"), d.get("run_id"))
            for d in docs]


def build_series_as_of(archive: list[dict], site_id: str, issue_time: datetime) -> dict[datetime, float]:
    """
    The forecast that was available at `issue_time` for a site: the newest vintage fetched at or before it.
    A vintage fetched later is never used (that would be leakage).
    """
    issue_time = utc(issue_time)
    candidates = [r for r in forecast_records(archive) if r["site_id"] == site_id and _t(r["fetched_at"]) <= issue_time]
    if not candidates:
        return {}
    newest = max(_t(r["fetched_at"]) for r in candidates)
    return {_t(r["valid_time"]): r["precipitation_mm"] for r in candidates if _t(r["fetched_at"]) == newest and r["valid_time"] is not None}


def _t(v):
    return utc(v if isinstance(v, datetime) else datetime.fromisoformat(v))


def coverage(archive: list[dict]) -> dict:
    fetches = sorted({str(r["fetched_at"]) for r in archive})
    return {"records": len(archive), "vintages": len(fetches), "first_fetch": fetches[0] if fetches else None,
            "last_fetch": fetches[-1] if fetches else None,
            "sites": len({r["site_id"] for r in archive}),
            "lead_hours_max": max((r["lead_hours"] for r in archive), default=None),
            "records_before_fetch": sum(1 for r in archive if r.get("before_fetch"))}




# =====================================================================================================================
# STORAGE SHAPES (TASK 07)
#
# FLAT   (stream gfs_forecast_vintages, TASK 04-06): one record per site, vintage and valid hour.
#        _id  = site | fetched_at | valid_time.  Never deleted. Still readable. Written only with shape="flat" (rollback).
# COMPACT (stream gfs_vintage_docs, default since TASK 07): one document per site and vintage (or per part of a vintage).
#        _id  = gfsvin | site | fetched_at | first valid hour | number of hours.
#        valid_times[i] and precipitation_mm[i] are the hour i of the flat records; lead, before_fetch and missing are
#        derived exactly as in `record()`, so `expand()` gives back the flat records with the same _id.
# The HOURLY identity (site | fetched_at | valid_time) is the same in both shapes. Readers merge the two shapes by it.
# A vintage is identified by fetched_at (retrieval time). Open-Meteo does not report the model initialisation time, so
# init_time is null with init_time_status "unknown": retrieval time is NEVER stored or labelled as initialisation time.
# =====================================================================================================================
VINTAGE_STREAM = "gfs_vintage_docs"
SHAPES = ("compact", "flat")
INIT_TIME_STATUS = "unknown: the Open-Meteo GFS API does not report the model initialisation time"


def _stamp(t: datetime) -> str:
    return f"{utc(t):%Y%m%dT%H%M%S%fZ}"


def hour_id(site_id, fetched_at: datetime, valid_time: datetime) -> str:
    return f"{site_id}|{_stamp(fetched_at)}|{utc(valid_time):%Y%m%dT%H%MZ}"


def vintage_key(site_id, fetched_at: datetime) -> str:
    """One forecast vintage of one site: site + retrieval time. Two different retrieval times are never the same vintage."""
    return f"{site_id}|{_stamp(fetched_at)}"


def vintage_doc_id(site_id, fetched_at: datetime, first_valid: datetime, hours: int) -> str:
    """
    Identity of one compact document: site + fetch + first valid hour + number of hours. The last two parts matter: a
    vintage that reaches the archive in two parts (the source was still being written) becomes two documents instead of
    the second part being rejected as a duplicate and lost.
    """
    return f"gfsvin|{site_id}|{_stamp(fetched_at)}|{utc(first_valid):%Y%m%dT%H%MZ}|{hours}"


def compact(records: list[dict]) -> list[dict]:
    """Hourly records -> one document per (site, fetched_at, source run). Lossless: see `expand`."""
    groups: dict[tuple, list[dict]] = {}
    for r in records:
        groups.setdefault((r["site_id"], utc(_t(r["fetched_at"])), r.get("source_run_id")), []).append(r)
    docs = []
    for (site, fetched, run), rows in sorted(groups.items(), key=lambda kv: (kv[0][0], kv[0][1], str(kv[0][2]))):
        rows = sorted({_t(r["valid_time"]): r for r in rows}.values(), key=lambda r: _t(r["valid_time"]))
        times = [utc(_t(r["valid_time"])) for r in rows]
        values = [r["precipitation_mm"] for r in rows]
        flags = ["INIT_TIME_UNKNOWN"]
        if any(b - a != timedelta(hours=1) for a, b in zip(times, times[1:])):
            flags.append("NON_CONTIGUOUS_HOURS")         # each value is still the hour ending at its own valid time
        if any(v is None for v in values):
            flags.append("HAS_MISSING_VALUES")           # None stays None: never 0
        docs.append({
            "_id": vintage_doc_id(site, fetched, times[0], len(rows)), "site_id": site, "fetched_at": fetched,
            "vintage_key": vintage_key(site, fetched), "valid_times": times, "precipitation_mm": values, "hours": len(rows),
            "unit": rows[0]["unit"], "accumulation": rows[0]["accumulation"],
            "accumulation_kind": "interval", "interval_hours": 1,
            "kind": "forecast", "source": rows[0]["source"], "grid_location": rows[0].get("grid_location"),
            "source_run_id": run,
            "init_time": None, "model_run_time": None, "init_time_status": INIT_TIME_STATUS,
            "retrieval_time_basis": "fetched_at = when the app received this forecast from the API",
            "issue_time_basis": rows[0]["issue_time_basis"],
            "hours_before_fetch": sum(1 for t in times if t <= fetched),
            "quality_flags": flags,
        })
    return docs


def expand(docs: list[dict]) -> list[dict]:
    """Compact documents -> the hourly records they came from (same `_id`, lead, flags)."""
    out = []
    for d in docs:
        for t, mm in zip(d["valid_times"], d["precipitation_mm"]):
            out.append(record(d["site_id"], _t(d["fetched_at"]), _t(t), mm, d.get("grid_location"), d.get("source_run_id")))
    return out


def cumulative_mm(series: dict[datetime, float | None]) -> dict[datetime, float | None]:
    """
    DERIVED running total from the stored 1-hour INTERVAL values (the archive stores intervals only). Once an hour is
    missing, the running total is unknown (None) from that hour on: a missing hour is never treated as 0 mm.
    """
    total, out = 0.0, {}
    for t in sorted(series):
        v = series[t]
        total = None if total is None or v is None else total + v
        out[t] = total
    return out


def _archived_hours(sink, keys) -> set:
    """Hourly ids already stored in the compact shape for these vintages: one indexed query per 1,000 vintage keys."""
    from app.modules.hydro_archive.sinks import _chunks
    out = set()
    for chunk in _chunks(sorted(keys)):
        for d in sink.find(VINTAGE_STREAM, {"vintage_key": {"$in": chunk}}, fields=["site_id", "fetched_at", "valid_times"]):
            out |= {hour_id(d["site_id"], _t(d["fetched_at"]), _t(t)) for t in d["valid_times"]}
    return out


def _append_compact(records: list[dict], sink, prefix: str) -> tuple[int, int, int]:
    """Store the hours not stored yet as compact documents. Returns (hours written, documents written, vintages)."""
    stored = _archived_hours(sink, {vintage_key(r["site_id"], _t(r["fetched_at"])) for r in records})
    new = [r for r in records if r["_id"] not in stored]
    by_fetch: dict[str, list[dict]] = {}
    for d in compact(new):
        by_fetch.setdefault(_stamp(d["fetched_at"]), []).append(d)
    hours = docs = 0
    for key, batch in sorted(by_fetch.items()):
        digest = hashlib.sha256("|".join(sorted(d["_id"] for d in batch)).encode()).hexdigest()[:8]
        inserted = sink.append(VINTAGE_STREAM, f"{prefix}_{key}_{digest}", batch)
        docs += inserted
        if inserted == len(batch):
            hours += sum(d["hours"] for d in batch)
        else:                                        # a concurrent collector stored some of them: count what THIS run stored
            mine = sink.find(VINTAGE_STREAM, {"_batch_run": sink.last_run_id}, fields=["hours"])
            hours += sum(d["hours"] for d in mine)
    return hours, docs, len(by_fetch)


def archive_vintages(documents: list[dict], sink, now: datetime | None = None, shape: str = "compact") -> dict:
    """
    Append the forecast hours that are not archived yet. Existing records are never touched.
    shape="compact" (default) writes one document per site and vintage; shape="flat" is the TASK 04-06 representation,
    kept as the ROLLBACK path. De-duplication looks up only the ids of this run (indexed), never the whole archive.
    """
    if shape not in SHAPES:
        raise ValueError(f"shape must be one of {SHAPES}")
    now = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
    records = list({r["_id"]: r for r in from_stored_documents(documents)}.values())
    if shape == "compact":
        written, docs, vintages = _append_compact(records, sink, "vin")
        result = {"status": "ok", "shape": shape, "fetched_at": now.isoformat(), "seen": len(records), "new": written,
                  "new_documents": docs, "already_archived": len(records) - written, "vintages_added": vintages}
    else:
        present = sink.existing_ids(STREAM, [r["_id"] for r in records])
        new = [r for r in records if r["_id"] not in present]
        by_fetch = {}
        for r in new:
            by_fetch.setdefault(_stamp(r["fetched_at"]), []).append(r)
        written = 0
        for key, batch in sorted(by_fetch.items()):
            digest = hashlib.sha256("|".join(sorted(r["_id"] for r in batch)).encode()).hexdigest()[:8]
            written += sink.append(STREAM, f"fetch_{key}_{digest}", batch)
        result = {"status": "ok", "shape": shape, "fetched_at": now.isoformat(), "seen": len(records), "new": written,
                  "already_archived": len(records) - len(new), "vintages_added": len(by_fetch)}
    from app.modules.hydro_archive.sinks import FallbackReporter, safe_log
    fallback = FallbackReporter(sink.fallback_dir() if hasattr(sink, "fallback_dir") else "data/archive/_fallback")
    logged, problem = safe_log(sink, LOG, result, fallback)
    if problem:
        result = {**result, "status": "degraded", "errors": [problem], "logged": False}
    return result


def all_hours(sink) -> list[dict]:
    """FULL READ of both shapes as hourly records, merged by hourly id (tools, tests and audits; not used by collectors)."""
    merged = {}
    for r in expand(sink.read_all(VINTAGE_STREAM)) + sink.read_all(STREAM):
        merged.setdefault(r["_id"], r)
    return list(merged.values())


# ---------- readers: both shapes, bounded indexed queries ----------
def latest_vintage_as_of(sink, site_id: str, issue_time: datetime) -> datetime | None:
    """Newest retrieval time <= issue_time for a site, over both shapes. Two indexed queries, one document each."""
    issue_time = utc(issue_time)
    best = None
    for stream in (VINTAGE_STREAM, STREAM):
        top = sink.find(stream, {"site_id": site_id, "fetched_at": {"$lte": issue_time}}, fields=["fetched_at"],
                        sort=[("fetched_at", -1)], limit=1)
        if top and (best is None or _t(top[0]["fetched_at"]) > best):
            best = _t(top[0]["fetched_at"])
    return best


def vintage_hours(sink, site_id: str, fetched_at: datetime) -> tuple[list[dict], list[str]]:
    """
    Every archived hour of one vintage, merged from both shapes by the hourly id. Returns (records, conflicts): a conflict
    is an hour stored with two different values (reported, never silently resolved).
    """
    fetched_at = utc(fetched_at)
    rows = expand(sink.find(VINTAGE_STREAM, {"vintage_key": vintage_key(site_id, fetched_at)}))
    rows += sink.find(STREAM, {"site_id": site_id, "fetched_at": fetched_at})
    merged, conflicts = {}, []
    for r in rows:
        old = merged.get(r["_id"])
        if old is not None and old["precipitation_mm"] != r["precipitation_mm"]:
            conflicts.append(r["_id"])
        merged.setdefault(r["_id"], r)
    return sorted(merged.values(), key=lambda r: _t(r["valid_time"])), conflicts


def load_series_as_of(sink, site_id: str, issue_time: datetime) -> dict[datetime, float]:
    """Same rule as `build_series_as_of`, read from the archive with bounded queries, whichever shape holds the vintage."""
    newest = latest_vintage_as_of(sink, site_id, issue_time)
    if newest is None:
        return {}
    rows, _ = vintage_hours(sink, site_id, newest)
    return build_series_as_of(rows, site_id, issue_time)


def series_as_of_compact(docs: list[dict], site_id: str, issue_time: datetime) -> dict[datetime, float]:
    """In-memory form of the as-of rule for compact documents (tests, measurement)."""
    return build_series_as_of(forecast_records(expand([d for d in docs if d["site_id"] == site_id])), site_id, issue_time)


# ---------- migration flat -> compact: additive, resumable, never deletes ----------
def migrate_flat_to_compact(sink, max_vintages: int | None = None) -> dict:
    """
    Copy flat records into compact documents, one retrieval time at a time (bounded memory). The flat records are NOT
    deleted or changed. Safe to stop at any point and to run again: hours already in compact form are skipped.
    """
    fetches = sink.distinct(STREAM, "fetched_at")
    done = hours = docs = 0
    for f in fetches[:max_vintages] if max_vintages else fetches:
        rows = sink.find(STREAM, {"fetched_at": _t(f)})
        h, d, _ = _append_compact(rows, sink, "migr")
        hours, docs, done = hours + h, docs + d, done + 1
    return {"retrieval_times": len(fetches), "processed": done, "hours_written": hours, "documents_written": docs}


def reconcile_shapes(sink) -> dict:
    """Every flat hour must exist in compact form with the same value (None == None). Per retrieval time, bounded memory."""
    fetches = sink.distinct(STREAM, "fetched_at")
    flat_n = matched = 0
    missing, mismatched = [], []
    for f in fetches:
        f = _t(f)
        flat = {r["_id"]: r for r in sink.find(STREAM, {"fetched_at": f})}
        keys = {vintage_key(r["site_id"], f) for r in flat.values()}
        comp = {}
        for k in keys:
            for r in expand(sink.find(VINTAGE_STREAM, {"vintage_key": k})):
                comp.setdefault(r["_id"], r)
        flat_n += len(flat)
        for i, r in flat.items():
            c = comp.get(i)
            if c is None:
                missing.append(i)
            elif (c["precipitation_mm"], c["accumulation"], c["unit"], round(c["lead_hours"], 9), c["before_fetch"]) != \
                    (r["precipitation_mm"], r["accumulation"], r["unit"], round(r["lead_hours"], 9), r.get("before_fetch", r["lead_hours"] <= 0)):
                mismatched.append(i)
            else:
                matched += 1
    return {"retrieval_times": len(fetches), "flat_hours": flat_n, "matched": matched, "missing_in_compact": len(missing),
            "value_mismatches": len(mismatched), "examples": (missing + mismatched)[:5], "ok": not missing and not mismatched}
