"""
Daily archive of the public FFWC observed water-level table.

Rules:
  * the raw page is kept byte for byte (write-once) so any later parser fix can re-read history;
  * every reading becomes a record that keeps the source text (value_raw), the cleaned value (value) and flags;
    a suspect 0.00 is value=None with the flag SUSPECT_ZERO: it is never turned into zero;
  * source time (observed_at, table_date) and collection time (fetched_at) are separate fields;
  * records are append-only: a reading seen again with the same text is skipped; with a different text it is stored
    as a REVISION (both versions are kept), never as a replacement;
  * a failed fetch or parse writes a log line and nothing else: earlier records are untouched.
"""

import base64
import hashlib
import re
from datetime import date, datetime, timedelta, timezone

from app.modules.hydro import stations as S

STREAM = "ffwc_observations"
LOG = "ffwc_fetch"
SOURCE_URL = "http://old.ffwc.gov.bd/ffwc_charts/waterlevelobs.php"
NAME_OK = re.compile(r"^[A-Za-z0-9][A-Za-z0-9 .'()/\-]{0,59}$")
STALE_AFTER = timedelta(days=2)
PLAUSIBLE_MMSL = (-5.0, 100.0)
JUMP_M = 3.0
MOSTLY_ZERO_SHARE = 0.9


def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def check_snapshot(html: str, parsed: dict, fetched_at: datetime, previous: dict[str, float] | None = None,
                   previous_names: set[str] | None = None) -> dict:
    """Quality findings for one snapshot. Findings never change a value; they are stored with the fetch log."""
    issues = []
    if "mMSL" not in html:
        issues.append({"code": "UNIT_NOT_STATED", "severity": "error", "detail": "the page does not state mMSL"})
    table_date = date.fromisoformat(parsed["table_date"])
    today = fetched_at.astimezone(timezone.utc).date()
    if table_date > today + timedelta(days=1):
        issues.append({"code": "DATE_IN_FUTURE", "severity": "error", "detail": parsed["table_date"]})
    age = today - table_date
    freshness = "stale" if age > STALE_AFTER else "fresh"
    if freshness == "stale":
        issues.append({"code": "SOURCE_STALE", "severity": "warning", "detail": f"table dated {age.days} day(s) before collection"})
    days = parsed["columns"]
    expected = [(table_date - timedelta(days=1)).strftime("%d-%m"), table_date.strftime("%d-%m")]
    if days != expected:
        issues.append({"code": "COLUMN_DATES_UNEXPECTED", "severity": "warning", "detail": f"{days} vs {expected}"})
    names = [s["station"] for s in parsed["stations"]]
    identities = station_identities(parsed["stations"])
    keys = [_bare(i["station_key"]) for i in identities]
    for n in names:
        if not NAME_OK.match(n):
            issues.append({"code": "STATION_NAME_INVALID", "severity": "error", "detail": n})
    slugs = [S.slug(n) for n in names]
    for k in sorted({k for k in slugs if slugs.count(k) > 1}):
        # TASK 07: no longer an error that blocks the page. The rows are kept APART under separate keys marked unresolved.
        issues.append({"code": "STATION_NAME_COLLISION", "severity": "warning", "detail": k})
    if previous_names is not None:
        for n in sorted(set(keys) - previous_names):
            issues.append({"code": "STATION_NEW", "severity": "info", "detail": n})
        for n in sorted(previous_names - set(keys)):
            issues.append({"code": "STATION_MISSING_NOW", "severity": "warning", "detail": n})
    values = [(s["station"], v) for s in parsed["stations"] for v in s["values"]]
    zeros = sum(1 for _, v in values if v.strip() in ("0.00", "0", "0.0"))
    if values and zeros / len(values) > MOSTLY_ZERO_SHARE:
        issues.append({"code": "MOSTLY_ZERO", "severity": "warning", "detail": f"{zeros}/{len(values)} readings are 0.00"})
    for s in parsed["stations"]:
        for v in s["values"]:
            if v.strip() in ("", "-", "--", "—"):          # the source's own "no reading" marker: stored as missing
                continue
            try:
                x = float(v)
            except ValueError:
                issues.append({"code": "VALUE_UNPARSEABLE", "severity": "warning", "detail": f"{s['station']}: {v!r}"})
                continue
            if x != 0 and not PLAUSIBLE_MMSL[0] <= x <= PLAUSIBLE_MMSL[1]:
                issues.append({"code": "VALUE_IMPLAUSIBLE", "severity": "warning", "detail": f"{s['station']}: {x}"})
        if not 0 < s["danger_level_mmsl"] < 150:
            issues.append({"code": "DANGER_LEVEL_IMPLAUSIBLE", "severity": "warning", "detail": f"{s['station']}: {s['danger_level_mmsl']}"})
    if previous:
        for s, ident in zip(parsed["stations"], identities):
            key = _bare(ident["station_key"])
            try:
                latest = float(s["values"][-1])
            except ValueError:
                continue
            if latest != 0 and key in previous and abs(latest - previous[key]) > JUMP_M:
                issues.append({"code": "VALUE_JUMP", "severity": "warning", "detail": f"{s['station']}: {previous[key]} -> {latest}"})
    return {"freshness": freshness, "issues": issues, "errors": sum(1 for i in issues if i["severity"] == "error")}


# =====================================================================================================================
# STATION IDENTITY (TASK 07)
#
# Three separate things, never collapsed into one:
#   1. SOURCE OBSERVATION identity  `_id` = station_key | variable | kind | source time | source. Which reading it is.
#   2. INTERNAL STATION ENTITY      `station_entity_id`: the series Rokkha files the reading under. FFWC's public page
#                                   carries NO station id (checked TASK 07: no id/code attribute or token in the page), so
#                                   the entity is derived from the published name and is UNVERIFIED.
#   3. MATCHING STATUS              `identity_status`: how sure that filing is. Nothing here is "verified": a link between
#                                   two names (a rename) needs authoritative evidence (FFWC/BWDB station list with ids).
# Rules: never merge on normalised names or similarity; never invent an official id (`official_station_id` stays null).
# A name collision on one page (two rows whose names normalise to the same key) no longer blocks the page: each row is
# kept under its own key, marked unresolved, and the other stations are archived as usual.
# =====================================================================================================================
IDENTITY_BASIS = "published station name (normalised); FFWC publishes no station id"


def _bare(station_key: str) -> str:
    return station_key.split(":", 1)[1] if station_key.startswith("ffwc-name:") else station_key


def _short(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()[:8]


def station_identities(rows: list[dict]) -> list[dict]:
    """
    One identity per table row, in row order.
      unique normalised name      -> ffwc-name:<slug>                          name_only_unverified
      collision, rows differ      -> ffwc-name:<slug>#<hash of exact name|river|basin>   name_collision_unresolved
      collision, rows identical   -> ffwc-name:<slug>#<hash>#row<n>            indistinguishable_rows_unresolved
    The hash is of the EXACT published text, so the same row gets the same key every day; nothing is merged.
    """
    slugs = [S.slug(r["station"]) for r in rows]
    attrs = [f"{r['station']}|{r['river']}|{r.get('basin')}" for r in rows]
    seen: dict[str, int] = {}
    out = []
    for slug, attr in zip(slugs, attrs):
        if slugs.count(slug) == 1:
            key, status = f"ffwc-name:{slug}", "name_only_unverified"
        elif attrs.count(attr) == 1:
            key, status = f"ffwc-name:{slug}#{_short(attr)}", "name_collision_unresolved"
        else:
            seen[attr] = seen.get(attr, 0) + 1
            key, status = f"ffwc-name:{slug}#{_short(attr)}#row{seen[attr]}", "indistinguishable_rows_unresolved"
        out.append({"station_key": key, "station_entity_id": key, "identity_status": status, "identity_basis": IDENTITY_BASIS})
    return out


def records_from_snapshot(parsed: dict, snapshot_sha: str, source_url: str, fetched_at: datetime) -> list[dict]:
    """One record per station and column: station facts + source value + cleaned value + both times."""
    out = []
    for row, ident in zip(parsed["stations"], station_identities(parsed["stations"])):
        for column, raw in zip(parsed["columns"], row["values"]):
            observed_at = S.column_timestamp(parsed["table_date"], column)
            o = S.normalise_observation(ident["station_key"], "water_level", raw, "mMSL", observed_at, "observed",
                                        "ffwc-public-table", source_url, fetched_at)
            o.update({
                "record_class": S.PHYSICAL_GAUGE, "institution": "FFWC / BWDB", "official_station_id": None,
                "station_name": row["station"], "river": row["river"], "basin": row["basin"],
                "danger_level_mmsl": row["danger_level_mmsl"], "table_date": parsed["table_date"],
                "snapshot_sha256": snapshot_sha, **ident,
            })
            out.append(o)
    return out


# =====================================================================================================================
# REVISION HISTORY (TASK 07)
#
# FFWC gives no revision id and no revision time. What Rokkha can know is which text it saw for an observation, and when
# it first saw it. Each OBSERVED STATE CHANGE is one event:
#     first state  = the observation record itself (_id = observation id)
#     later states = revision events, _id = <observation id>|rev|t<sha256(previous event id | new text)[:16]>
# The identity is the TRANSITION (from which earlier state, to which text), not the text alone. So:
#     100 -> 120 -> 100  is three events (the return to 100 follows a different event, so it has a different id);
#     the same page read again, by any run or a second collector, gives the same ids and is stored once;
#     an unchanged reading on a different page (another station changed) adds nothing for this observation.
# fetched_at of an event = when Rokkha FIRST saw that state (first-observed time). source_revision_time stays null: the
# source does not say when it changed the value. Changes that happened and were undone between two of our runs are
# invisible: we only keep what we observed. Every page is still kept (ffwc_raw) and every run is in the fetch log.
# Revisions written by TASK 06 (`|rev|<hash of text>`) and TASK 04 (`|rev|<time>`) are read as events too.
# =====================================================================================================================
REVISION_TIME_BASIS = "fetched_at = first time Rokkha saw this state; FFWC does not publish when a value was revised"


def transition_id(observation_id: str, previous_event_id: str, value_raw: str) -> str:
    return f"{observation_id}|rev|t{hashlib.sha256(f'{previous_event_id}|{value_raw}'.encode('utf-8')).hexdigest()[:16]}"


def revision_id(observation_id: str, value_raw: str) -> str:
    """TASK 06 identity (observation + text). Kept to read older archives; new events use `transition_id`."""
    return f"{observation_id}|rev|{hashlib.sha256(value_raw.encode('utf-8')).hexdigest()[:16]}"


def _time(value) -> datetime:
    t = value if isinstance(value, datetime) else datetime.fromisoformat(str(value))
    return t.replace(tzinfo=timezone.utc) if t.tzinfo is None else t.astimezone(timezone.utc)


def _rows(existing) -> list[dict]:
    import json
    if isinstance(existing, dict):                         # TASK 04-06 callers pass {_id: serialized record}
        return [json.loads(v) if isinstance(v, str) else v for v in existing.values()]
    return list(existing)


def latest_states(known_rows, as_of: datetime | None = None) -> dict[str, dict]:
    """observation id -> the newest event (by first-observed time, then id) seen at or before `as_of`."""
    latest: dict[str, dict] = {}
    for r in known_rows:
        if as_of is not None and _time(r["fetched_at"]) > as_of:
            continue
        obs = r.get("revises") or r["_id"]
        key = (_time(r["fetched_at"]), r["_id"])
        if obs not in latest or key > latest[obs][0]:
            latest[obs] = (key, r)
    return {k: v[1] for k, v in latest.items()}


def split_new_and_revisions(records: list[dict], existing, as_of: datetime | None = None) -> tuple[list[dict], list[dict]]:
    """
    Records not archived yet, and revision events. Neither replaces anything. `existing` holds the archived events of
    these observations (a list of records, or the older {_id: line} form). `as_of` limits "latest" to what had been
    seen by then (used by replay and backfill so an older page is compared with the state of its own time).
    """
    known_rows = _rows(existing)
    known_obs = {r.get("revises") or r["_id"] for r in known_rows}
    all_ids = {r["_id"] for r in known_rows}
    latest = latest_states(known_rows, as_of)
    new, revisions, queued = [], [], set()
    for r in records:
        if r["_id"] not in known_obs:
            if r["_id"] not in queued:
                queued.add(r["_id"])
                new.append(r)
            continue
        last = latest.get(r["_id"])
        if last is None or last.get("value_raw") == r["value_raw"]:
            continue                                        # unchanged state (or a page older than anything we hold)
        rid = transition_id(r["_id"], last["_id"], r["value_raw"])
        if rid in all_ids or rid in queued:
            continue
        queued.add(rid)
        revisions.append({**r, "_id": rid, "revises": r["_id"], "previous_event_id": last["_id"],
                          "previous_value_raw": last.get("value_raw"), "first_observed_at": r["fetched_at"],
                          "source_revision_time": None, "revision_time_basis": REVISION_TIME_BASIS,
                          "quality_flags": sorted(set(r["quality_flags"]) | {"REVISED_SOURCE_VALUE"})})
    return new, revisions


def known_events(sink, observation_ids: list[str]) -> list[dict]:
    """Every archived event (original + revisions) of these observations: two indexed queries per 1,000 ids."""
    from app.modules.hydro_archive.sinks import _chunks
    fields = ["fetched_at", "value_raw", "revises"]
    out = {}
    for chunk in _chunks(dict.fromkeys(observation_ids)):
        for r in sink.find(STREAM, {"_id": {"$in": chunk}}, fields=fields) + sink.find(STREAM, {"revises": {"$in": chunk}}, fields=fields):
            out[r["_id"]] = r
    return list(out.values())


RECENT_DAYS = 10            # window for the quality comparison ONLY (value jumps, stations new/missing). Never for de-duplication.


def _recent_context(sink, now: datetime) -> tuple[dict, set | None]:
    rows = sink.find(STREAM, {"observed_at": {"$gte": now - timedelta(days=RECENT_DAYS)}, "revises": {"$exists": False}},
                     fields=["station_key", "observed_at", "value"], sort=[("observed_at", 1)])
    latest = {}
    for r in rows:
        if r.get("value") is not None:
            latest[_bare(r["station_key"])] = r["value"]
    names = {_bare(r["station_key"]) for r in rows}
    return latest, (names or None)


def collect(fetch, sink, now: datetime | None = None, source_url: str = SOURCE_URL, fallback=None, mode: str = "live",
            provenance: str | None = None) -> dict:
    """
    One collection run. `fetch(url)` returns (status_code, bytes). Never raises for source or storage problems.

    status: ok | degraded | failed | unparsed | storage_failed
      ok             everything stored and the run is logged
      degraded       the data is stored but the batch manifest or the run log could not be written (see `errors`)
      failed         the source could not be read
      unparsed       the page did not pass the checks
      storage_failed a record could not be stored (a retry is safe; `replay_raw_pages` re-reads stored pages)
    mode "backfill": `now` is the time the page was RETRIEVED (an operator-supplied saved page) and `provenance` says
    where it came from; states are compared with what was archived as of that time. Queries are bounded to the ids
    on the page (whole history) and a recent window for the quality comparison.
    """
    from app.modules.hydro_archive.sinks import FallbackReporter, PartialBatchError, safe_log
    now = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
    fallback = fallback or FallbackReporter(sink.fallback_dir() if hasattr(sink, "fallback_dir") else "data/archive/_fallback")
    log = {"fetched_at": now.isoformat(), "url": source_url, "status": "failed", "mode": mode}
    if provenance:
        log["provenance"] = provenance
    errors: list[dict] = []
    result = {"new": 0, "revisions": 0}

    def problem(stage, error):
        errors.append({"stage": stage, "error": f"{type(error).__name__}: {error}"[:300]})

    def finish(status):
        log["status"] = status
        if errors:
            log["errors"] = errors
            log.setdefault("error", errors[0]["error"])
        written, log_problem = safe_log(sink, LOG, log, fallback)
        if log_problem:
            errors.append(log_problem)
            if status == "ok":
                status = "degraded"
        out = {**result, "status": status, "errors": errors, "logged": written}
        if errors:
            out["error"] = errors[0]["error"]
        if log.get("quality"):
            out["quality"] = log["quality"]
        if "table_date" in log:
            out["table_date"] = log["table_date"]
        return out

    try:
        status, body = fetch(source_url)
    except Exception as error:                                         # network, DNS, timeout
        problem("fetch", error)
        return finish("failed")
    log.update(http_status=status, bytes=len(body), sha256=sha256(body))
    if status != 200 or not body:
        errors.append({"stage": "fetch", "error": f"HTTP {status}"})
        return finish("failed")
    storage_failed = False
    try:
        if not sink.existing_ids("ffwc_raw", [log["sha256"]]):
            # The page itself, byte for byte (base64), once per distinct content. Stored BEFORE the readings, so a crash
            # after this point loses nothing: replay_raw_pages re-reads it.
            raw = {"_id": log["sha256"], "fetched_at": now.isoformat(), "url": source_url, "bytes": len(body),
                   "html_base64": base64.b64encode(body).decode(), "mode": mode}
            if provenance:
                raw["provenance"] = provenance
            sink.append("ffwc_raw", f"{now.strftime('%Y%m%dT%H%M%SZ')}_{log['sha256'][:8]}", [raw])
    except PartialBatchError as error:
        problem("raw_manifest", error)
    except Exception as error:
        problem("raw_store", error)
        storage_failed = True
    try:
        html = body.decode("utf-8", errors="replace")
        parsed = S.parse_ffwc_water_level_table(html, "observed")
        latest, previous_names = _recent_context(sink, now)
        quality = check_snapshot(html, parsed, now, latest or None, previous_names)
        log["quality"] = quality
        if quality["errors"]:
            errors.append({"stage": "parse", "error": "quality errors: " + "; ".join(i["code"] for i in quality["issues"] if i["severity"] == "error")})
            return finish("unparsed")
        records = records_from_snapshot(parsed, log["sha256"], source_url, now)
        new, revisions = split_new_and_revisions(records, known_events(sink, [r["_id"] for r in records]), as_of=now)
        log.update(table_date=parsed["table_date"], stations=len(parsed["stations"]), records_seen=len(records), records_new=len(new),
                   revisions=len(revisions), valid_values=sum(1 for r in records if r["value"] is not None),
                   suspect_zero=sum(1 for r in records if "SUSPECT_ZERO" in r["quality_flags"]),
                   unresolved_identities=sorted({r["station_key"] for r in records if r["identity_status"] != "name_only_unverified"}))
    except Exception as error:
        problem("parse", error)
        return finish("storage_failed" if storage_failed else "unparsed")
    try:
        sink.append(STREAM, f"{now.strftime('%Y%m%dT%H%M%SZ')}_{log['sha256'][:8]}", new + revisions)
        result.update(new=len(new), revisions=len(revisions))
    except PartialBatchError as error:
        result.update(new=len(new), revisions=len(revisions))
        problem("observations_manifest", error)
    except Exception as error:
        problem("observations_store", error)
        storage_failed = True
    if storage_failed:
        return finish("storage_failed")
    return finish("degraded" if errors else "ok")


def backfill_snapshot(sink, body: bytes, retrieved_at: datetime, source_url: str, provenance: str, fallback=None) -> dict:
    """
    Archive a page that was saved earlier (by an operator, from an approved source). Uses the same path as a live run:
    raw page kept, ids deterministic, nothing overwritten, a repeat adds nothing. `retrieved_at` is when the page was
    obtained (NOT the observation time, which comes from the page). This never fetches anything.
    """
    return collect(lambda url: (200, body), sink, retrieved_at, source_url, fallback, mode="backfill", provenance=provenance)


def replay_raw_pages(sink, fallback=None) -> dict:
    """
    Recovery after an interrupted run: re-read every stored page in the order it was seen (fetch log + raw pages) and add
    the readings or state changes that are missing. Each page is compared with the archive AS OF its own time, so a
    reverted value between two pages is recovered too. Idempotent: deterministic ids, nothing is replaced.
    """
    from app.modules.hydro_archive.sinks import FallbackReporter
    times: dict[tuple, None] = {}
    for l in sink.find_log(LOG, {"sha256": {"$exists": True}, "http_status": 200}, sort=[("fetched_at", 1)]):
        times[(l["fetched_at"], l["sha256"])] = None
    for r in sink.find("ffwc_raw", {}, fields=["fetched_at"]):
        times[(r["fetched_at"], r["_id"])] = None
    added = {"pages": 0, "new": 0, "revisions": 0, "pages_missing": []}
    raw_cache: dict[str, bytes | None] = {}
    for fetched_at, sha in sorted(times, key=lambda k: _time(k[0])):
        if sha not in raw_cache:
            got = sink.find("ffwc_raw", {"_id": sha}, fields=["html_base64"])
            raw_cache[sha] = base64.b64decode(got[0]["html_base64"]) if got else None
        body = raw_cache[sha]
        if body is None:
            added["pages_missing"].append({"fetched_at": str(fetched_at), "sha256": sha})
            continue
        parsed = S.parse_ffwc_water_level_table(body.decode("utf-8", errors="replace"), "observed")
        t = _time(fetched_at)
        records = records_from_snapshot(parsed, sha, SOURCE_URL, t)
        new, revisions = split_new_and_revisions(records, known_events(sink, [r["_id"] for r in records]), as_of=t)
        if new or revisions:
            sink.append(STREAM, f"replay_{t.strftime('%Y%m%dT%H%M%SZ')}_{sha[:8]}", new + revisions)
        added["pages"] += 1
        added["new"] += len(new)
        added["revisions"] += len(revisions)
    return added


def revision_history(sink, observation_id: str) -> list[dict]:
    """All observed states of one observation, oldest first: [{_id, value_raw, first_observed_at, previous_event_id}]."""
    rows = sink.find(STREAM, {"$or": [{"_id": observation_id}, {"revises": observation_id}]})
    return [{"_id": r["_id"], "value_raw": r.get("value_raw"), "first_observed_at": r["fetched_at"],
             "previous_event_id": r.get("previous_event_id")} for r in sorted(rows, key=lambda r: (_time(r["fetched_at"]), r["_id"]))]


# =====================================================================================================================
# MISSING DAYS (TASK 07)
# The public page shows two columns: yesterday 06:00 and today 06:00. That is the ONLY history it offers (no date
# parameter, no archive listing on the public page). So a day can be recovered from the live page only while it is one
# of those two columns; after that only a saved page or an approved historical source can fill it. A gap is recorded
# explicitly (stream ffwc_gaps), never filled with an estimate.
# =====================================================================================================================
LIVE_WINDOW_DAYS = 1


def observation_dates(sink) -> list[str]:
    """Dates (Asia/Dhaka table dates) with at least one archived reading. Derived from the indexed distinct table dates:
    each table holds its own date and the day before."""
    covered = set()
    for d in sink.distinct(STREAM, "table_date"):
        day = date.fromisoformat(d)
        covered.update({day.isoformat(), (day - timedelta(days=1)).isoformat()})
    return sorted(covered)


def gap_report(sink, now: datetime | None = None, start: str | None = None) -> dict:
    now = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
    covered = observation_dates(sink)
    if not covered:
        return {"first": None, "last_expected": None, "missing": [], "recoverable_from_live_page": [], "unrecoverable_from_live_page": []}
    today = (now + timedelta(hours=S.SOURCE_UTC_OFFSET_HOURS)).date()
    first = date.fromisoformat(start or covered[0])
    have = set(covered)
    missing = [(first + timedelta(days=i)).isoformat() for i in range((today - first).days + 1)
               if (first + timedelta(days=i)).isoformat() not in have]
    live = {(today - timedelta(days=i)).isoformat() for i in range(LIVE_WINDOW_DAYS + 1)}
    return {"first": first.isoformat(), "last_expected": today.isoformat(), "missing": missing,
            "recoverable_from_live_page": [d for d in missing if d in live],
            "unrecoverable_from_live_page": [d for d in missing if d not in live]}


def record_gaps(sink, now: datetime | None = None) -> dict:
    """Append one record per day that the live page can no longer provide. Idempotent (id = the date); never deleted.
    If a saved page later fills the day, the gap record stays as history and gap_report shows the day as covered."""
    now = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
    report = gap_report(sink, now)
    days = report["unrecoverable_from_live_page"]
    present = sink.existing_ids("ffwc_gaps", [f"gap|{d}" for d in days])
    new = [{"_id": f"gap|{d}", "date": d, "status": "unrecoverable_from_live_page", "detected_at": now.isoformat(),
            "reason": "no archived table holds this date and the public page shows only yesterday and today",
            "recovery": "only a saved page or an approved historical source (needs approval); never estimated"}
           for d in days if f"gap|{d}" not in present]
    written = sink.append("ffwc_gaps", f"gaps_{now:%Y%m%dT%H%M%SZ}", new) if new else 0
    return {**report, "gap_records_added": written}


# ---------- station identity report (unverified candidates only) ----------
def identity_report(sink, rename_window_days: int = 7) -> dict:
    """Name variants per station key, unresolved keys, and POSSIBLE renames (one key stops, another starts on the same
    river and basin soon after). Candidates are never merged; each needs authoritative evidence."""
    keys = sink.distinct(STREAM, "station_key")
    entities = []
    for k in keys:
        first = sink.find(STREAM, {"station_key": k}, fields=["observed_at", "river", "basin", "identity_status"], sort=[("observed_at", 1)], limit=1)[0]
        last = sink.find(STREAM, {"station_key": k}, fields=["observed_at"], sort=[("observed_at", -1)], limit=1)[0]
        entities.append({"station_key": k, "names": sink.distinct(STREAM, "station_name", {"station_key": k}),
                         "river": first.get("river"), "basin": first.get("basin"),
                         "identity_status": first.get("identity_status", "name_only_unverified"),
                         "first": _time(first["observed_at"]), "last": _time(last["observed_at"])})
    candidates = []
    for a in entities:
        for b in entities:
            # b starts after a and outlives it, on the same river and basin; they may share one day (the page shows two
            # days, so the last column under the old name and the first under the new name can be the same date).
            if a is not b and (a["river"], a["basin"]) == (b["river"], b["basin"]) and a["first"] < b["first"] and a["last"] < b["last"] and \
                    -timedelta(days=1) <= b["first"] - a["last"] <= timedelta(days=rename_window_days):
                candidates.append({"from": a["station_key"], "to": b["station_key"], "status": "candidate_unverified",
                                   "evidence_needed": "FFWC/BWDB station list with ids, or a dated notice of the rename"})
    return {"stations": len(entities), "unresolved": [e["station_key"] for e in entities if e["identity_status"] != "name_only_unverified"],
            "aliases": {e["station_key"]: e["names"] for e in entities if len(e["names"]) > 1},
            "rename_candidates": candidates, "verified_links": 0}


def status_report(sink, now: datetime | None = None, fallback_dir=None, log_window: int = 60) -> dict:
    """
    Source availability and freshness. Bounded: totals come from counts (indexed or collection metadata), the run
    sequence from the newest `log_window` log rows (index on fetched_at), dates from the indexed distinct table dates.
    Nothing loads the archived records.
    """
    now = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
    recent = list(reversed(sink.find_log(LOG, sort=[("fetched_at", -1)], limit=log_window)))
    good = ("ok", "degraded")
    consecutive = 0
    for l in reversed(recent):
        if l["status"] in good:
            break
        consecutive += 1
    last_ok = next((l for l in reversed(recent) if l["status"] in good), None)
    if last_ok is None:
        found = sink.find_log(LOG, {"status": {"$in": list(good)}}, sort=[("fetched_at", -1)], limit=1)
        last_ok = found[0] if found else None
    days = sink.distinct(STREAM, "table_date")
    last_table = days[-1] if days else None
    from app.modules.hydro_archive.sinks import FallbackReporter
    fb = FallbackReporter(fallback_dir or (sink.fallback_dir() if hasattr(sink, "fallback_dir") else "data/archive/_fallback")).read()
    return {
        "fallback_failures": len(fb), "degraded_runs": sink.count_log(LOG, {"status": "degraded"}),
        "attempts": sink.count_log(LOG), "successes": sink.count_log(LOG, {"status": {"$in": list(good)}}),
        "consecutive_failures": consecutive, "consecutive_failures_counted_over": len(recent),
        "last_success_at": last_ok["fetched_at"] if last_ok else None,
        "last_error": next((l.get("error") for l in reversed(recent) if l["status"] != "ok"), None),
        "archived_records": sink.estimated_count(STREAM), "archived_records_basis": "total, all history (collection count)",
        "records_last_7_days": sink.count(STREAM, {"observed_at": {"$gte": now - timedelta(days=7)}}),
        "table_dates": days, "latest_table_date": last_table,
        "freshness": ("missing" if not last_table else "stale" if now.date() - date.fromisoformat(last_table) > STALE_AFTER else "fresh"),
        "missing_table_dates": list(_gaps(days)),
    }


def _gaps(days: list[str]):
    ds = [date.fromisoformat(d) for d in days]
    for a, b in zip(ds, ds[1:]):
        for i in range(1, (b - a).days):
            yield (a + timedelta(days=i)).isoformat()
