"""
Where archived records go. Two sinks, both APPEND-ONLY: an existing record is never replaced or deleted, and the
sinks never issue an update or a delete (so the database account needs neither).

FileSink   immutable batch files on disk (data/archive/...). Written to a temporary name, fsynced, renamed: a crash leaves
           a complete batch or none. A per-stream file lock makes "read what exists, then write" one step, so two
           collectors on one machine cannot both write the same record.
MongoSink  insert-only into `archive_*` collections. The record's _id is the de-duplication key, enforced by the database
           (a repeated _id is rejected and counted as skipped), so concurrent collectors cannot duplicate a record.
           It refuses Atlas without allow_remote and the protected database names.

BATCH STATES (both sinks). A batch is a set of records written by one `append` call (one RUN). Its state is kept as
append-only EVENTS, never updated: `started`, then `completed` (all records durable) or `failed` (the write raised).
A run that has `started` but neither `completed` nor `failed` is `in_progress` while young and `recovery_required` once
older than STALE_AFTER (a crashed collector). `recover_batches` adds a `recovered` event that states what was found; it
does not pretend the batch completed normally. A batch is only `completed` after every record is persisted.
Every record carries `_batch` (batch name) and `_batch_run` (run id), so a manifest can be checked against the records.
"""

import fcntl
import hashlib
import json
import os
import sys
import uuid
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path

PROTECTED_DATABASES = {"hydro_check"}
STALE_AFTER = timedelta(minutes=30)
TERMINAL = {"completed", "failed", "recovered"}


def _default(value):
    return value.isoformat() if hasattr(value, "isoformat") else str(value)


def _line(record) -> str:
    return json.dumps(record, separators=(",", ":"), default=_default, sort_keys=True)


def _now() -> datetime:
    return datetime.now(timezone.utc)


class PartialBatchError(Exception):
    """Records were stored but the batch bookkeeping failed afterwards. The data is safe; the manifest is not."""

    def __init__(self, message, inserted, run_id):
        super().__init__(message)
        self.inserted, self.run_id = inserted, run_id


def ids_digest(records) -> str:
    return hashlib.sha256("|".join(sorted(r["_id"] for r in records)).encode()).hexdigest()


def new_run_id(batch_name: str) -> str:
    # A run id names one attempt (it is NOT an observation identity), so a clock and a random part are fine.
    return f"{batch_name}#{_now().strftime('%Y%m%dT%H%M%S%fZ')}-{uuid.uuid4().hex[:6]}"


def event(stream, run_id, batch, state, **extra) -> dict:
    return {"_id": f"{run_id}|{state}", "stream": stream, "run_id": run_id, "batch": batch, "state": state, "at": _now(), **extra}


def stamp(records, batch, run_id):
    """De-duplicate inside the batch (first wins) and stamp provenance. Returns new dicts; inputs are not changed."""
    seen, out = set(), []
    for r in records:
        if r["_id"] in seen:
            continue
        seen.add(r["_id"])
        out.append({**r, "_batch": batch, "_batch_run": run_id})
    return out


def _to_time(value):
    return value if isinstance(value, datetime) else datetime.fromisoformat(value)


ID_CHUNK = 1000


def _chunks(values, size=ID_CHUNK):
    values = list(values)
    for i in range(0, len(values), size):
        yield values[i:i + size]


def _comparable(stored, wanted):
    """A file-sink value made comparable with a query value: ISO text becomes a UTC datetime when the query holds a datetime."""
    if isinstance(wanted, datetime):
        if isinstance(stored, str):
            try:
                stored = datetime.fromisoformat(stored)
            except ValueError:
                return None
        if isinstance(stored, datetime) and stored.tzinfo is None:
            stored = stored.replace(tzinfo=timezone.utc)
    return stored


def _equal(stored, wanted) -> bool:
    if isinstance(wanted, datetime) and wanted.tzinfo is None:
        wanted = wanted.replace(tzinfo=timezone.utc)
    return _comparable(stored, wanted) == wanted


def matches(doc: dict, query: dict) -> bool:
    """The subset of MongoDB query semantics the archive uses, for the file sink: equality, $in, $nin, $ne, $exists,
    $lt/$lte/$gt/$gte and $or. A missing field equals None, as in MongoDB."""
    for field, cond in query.items():
        if field == "$or":
            if not any(matches(doc, c) for c in cond):
                return False
            continue
        present, value = field in doc, doc.get(field)
        if isinstance(cond, dict) and cond and all(k.startswith("$") for k in cond):
            for op, arg in cond.items():
                if op == "$exists":
                    ok = present == bool(arg)
                elif op == "$in":
                    ok = any(_equal(value, a) for a in arg)
                elif op == "$nin":
                    ok = not any(_equal(value, a) for a in arg)
                elif op == "$ne":
                    ok = not _equal(value, arg)
                elif op in ("$lt", "$lte", "$gt", "$gte"):
                    a = arg.replace(tzinfo=timezone.utc) if isinstance(arg, datetime) and arg.tzinfo is None else arg
                    v = _comparable(value, a)
                    if v is None:
                        return False
                    ok = {"$lt": v < a, "$lte": v <= a, "$gt": v > a, "$gte": v >= a}[op]
                else:
                    raise ValueError(f"unsupported operator {op}")
                if not ok:
                    return False
        elif not _equal(value, cond):
            return False
    return True


def _sort_key(value):
    if isinstance(value, datetime):
        return (1, value.astimezone(timezone.utc).isoformat() if value.tzinfo else value.isoformat() + "+00:00")
    if isinstance(value, str):
        try:
            return (1, datetime.fromisoformat(value).astimezone(timezone.utc).isoformat())
        except ValueError:
            return (1, value)
    return (0, "") if value is None else (1, value)


def _project(doc, fields):
    return doc if fields is None else {k: doc[k] for k in ("_id", *fields) if k in doc}


def batch_states(events: list[dict], now: datetime | None = None, stale_after: timedelta = STALE_AFTER) -> dict:
    """run_id -> {state, batch, ...}. state is one of started-derived in_progress / recovery_required, completed, failed, recovered."""
    now = now or _now()
    runs = {}
    for e in sorted(events, key=lambda e: str(e["at"])):
        r = runs.setdefault(e["run_id"], {"run_id": e["run_id"], "batch": e["batch"], "started_at": None, "events": []})
        r["events"].append(e["state"])
        if e["state"] == "started":
            r["started_at"] = e["at"]
            r.update(offered=e.get("offered"), ids_digest=e.get("ids_digest"))
        if e["state"] in TERMINAL:
            r["state"] = e["state"]
            r.update({k: e[k] for k in ("inserted", "skipped_existing", "error", "found") if k in e})
    for r in runs.values():
        if "state" not in r:
            started = _to_time(r["started_at"]) if r["started_at"] else None
            if started is not None and started.tzinfo is None:
                started = started.replace(tzinfo=timezone.utc)
            r["state"] = "recovery_required" if started is None or now - started > stale_after else "in_progress"
    return runs


class FallbackReporter:
    """
    Last-resort failure record when the sink's own log cannot be written: a local append-only file, written with fsync.
    If even that fails the line goes to stderr, which a scheduler captures. It never raises.
    """

    def __init__(self, directory):
        self.path = Path(directory) / "failures.ndjson"

    def write(self, record: dict) -> str:
        try:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            with open(self.path, "a", encoding="utf-8") as f:
                f.write(_line(record) + "\n")
                f.flush()
                os.fsync(f.fileno())
            return "file"
        except Exception as error:
            try:
                print("ARCHIVE-FALLBACK " + _line({**record, "fallback_error": f"{type(error).__name__}: {error}"[:200]}), file=sys.stderr, flush=True)
            except Exception:
                return "lost"
            return "stderr"

    def read(self) -> list[dict]:
        return [json.loads(l) for l in self.path.read_text(encoding="utf-8").splitlines()] if self.path.exists() else []


def safe_log(sink, stream: str, record: dict, fallback: FallbackReporter | None) -> tuple[bool, dict | None]:
    """Write a log row. Returns (written, error). On failure the row goes to the fallback; this never raises."""
    try:
        sink.log(stream, record)
        return True, None
    except Exception as error:
        problem = {"stage": "log", "error": f"{type(error).__name__}: {error}"[:300]}
        where = fallback.write({**record, "log_error": problem["error"], "stream": stream}) if fallback else "none"
        problem["fallback"] = where
        return False, problem


class FileSink:
    def __init__(self, root: Path):
        self.root = Path(root)

    def _folder(self, stream: str) -> Path:
        folder = self.root / stream / "batches"
        folder.mkdir(parents=True, exist_ok=True)
        return folder

    @contextmanager
    def _lock(self, stream: str):
        (self.root / stream).mkdir(parents=True, exist_ok=True)
        with open(self.root / stream / ".lock", "a") as handle:
            fcntl.flock(handle, fcntl.LOCK_EX)
            try:
                yield
            finally:
                fcntl.flock(handle, fcntl.LOCK_UN)

    def existing(self, stream: str) -> dict[str, str]:
        """_id -> serialized record, for everything archived in this stream. FULL READ: no collector uses it any more
        (TASK 07); kept for scripts and tests that want every record."""
        seen = {}
        for path in sorted(self._folder(stream).glob("*.ndjson")):
            with open(path, encoding="utf-8") as f:
                for line in f:
                    record = json.loads(line)
                    seen.setdefault(record["_id"], line.strip())
        return seen

    def _iter(self, stream: str):
        for path in sorted(self._folder(stream).glob("*.ndjson")):
            with open(path, encoding="utf-8") as f:
                for line in f:
                    yield json.loads(line)

    def _all_ids(self, stream: str) -> set:
        return {r["_id"] for r in self._iter(stream)}

    # The file sink is the LOCAL/development sink. Its lookups read the batch files (linear in the archive size, but they
    # keep only matching records in memory). The production sink is MongoSink, whose lookups use indexes.
    def existing_ids(self, stream: str, ids) -> set:
        wanted = set(ids)
        return {r["_id"] for r in self._iter(stream) if r["_id"] in wanted} if wanted else set()

    def find(self, stream: str, query: dict | None = None, fields=None, sort=None, limit=None) -> list[dict]:
        rows = [_project(r, fields) for r in self._iter(stream) if matches(r, query or {})]
        return _sorted_limited(rows, sort, limit)

    def distinct(self, stream: str, field: str, query: dict | None = None) -> list:
        return sorted({r.get(field) for r in self._iter(stream) if matches(r, query or {}) and r.get(field) is not None}, key=_sort_key)

    def count(self, stream: str, query: dict | None = None) -> int:
        return sum(1 for r in self._iter(stream) if matches(r, query or {}))

    def estimated_count(self, stream: str) -> int:
        return self.count(stream)

    def find_log(self, stream: str, query: dict | None = None, sort=None, limit=None) -> list[dict]:
        return _sorted_limited([r for r in self.read_log(stream) if matches(r, query or {})], sort, limit)

    def count_log(self, stream: str, query: dict | None = None) -> int:
        return len(self.find_log(stream, query))

    def _event(self, stream: str, e: dict):
        folder = self.root / stream
        folder.mkdir(parents=True, exist_ok=True)
        with open(folder / "manifest.ndjson", "a", encoding="utf-8") as f:
            f.write(_line(e) + "\n")
            f.flush()
            os.fsync(f.fileno())

    def batch_events(self, stream: str) -> list[dict]:
        path = self.root / stream / "manifest.ndjson"
        return [json.loads(l) for l in path.read_text(encoding="utf-8").splitlines()] if path.exists() else []

    def add_event(self, stream: str, e: dict):
        self._event(stream, e)

    def append(self, stream: str, batch_name: str, records: list[dict]) -> int:
        """
        Write the records that are not archived yet as one immutable batch file. Returns how many were written.
        Check and write happen under one lock, so concurrent collectors cannot both write the same record.
        """
        if not records:
            return 0
        run_id = new_run_id(batch_name)
        self.last_run_id = run_id
        with self._lock(stream):
            seen = self._all_ids(stream)
            offered = stamp(records, batch_name, run_id)
            new = [r for r in offered if r["_id"] not in seen]
            self._event(stream, event(stream, run_id, batch_name, "started", offered=len(offered), ids_digest=ids_digest(offered)))
            written = 0
            try:
                if new:
                    folder = self._folder(stream)
                    final = folder / f"{batch_name}.ndjson"
                    n = 1
                    while final.exists():                   # same name, different records: never replace, take the next name
                        n += 1
                        final = folder / f"{batch_name}__{n}.ndjson"
                    temporary = folder / f".{final.stem}.tmp"
                    with open(temporary, "w", encoding="utf-8") as f:
                        for r in new:
                            f.write(_line(r) + "\n")
                        f.flush()
                        os.fsync(f.fileno())
                    os.rename(temporary, final)
                    written = len(new)
            except Exception as error:
                self._try_event(stream, event(stream, run_id, batch_name, "failed", error=f"{type(error).__name__}: {error}"[:300]))
                raise
            try:
                self._event(stream, event(stream, run_id, batch_name, "completed", inserted=written, skipped_existing=len(offered) - written))
            except Exception as error:
                raise PartialBatchError(f"records stored, manifest not: {error}", written, run_id) from error
            return written

    def _try_event(self, stream, e):
        try:
            self._event(stream, e)
        except Exception:
            pass

    def log(self, stream: str, record: dict):
        """Append-only log line (fetch attempts). Each call is one short line, appended and flushed."""
        folder = self.root / stream
        folder.mkdir(parents=True, exist_ok=True)
        with open(folder / "log.ndjson", "a", encoding="utf-8") as f:
            f.write(_line(record) + "\n")
            f.flush()
            os.fsync(f.fileno())

    def read_log(self, stream: str) -> list[dict]:
        path = self.root / stream / "log.ndjson"
        return [json.loads(l) for l in path.read_text(encoding="utf-8").splitlines()] if path.exists() else []

    def read_all(self, stream: str) -> list[dict]:
        out = []
        for path in sorted(self._folder(stream).glob("*.ndjson")):
            out.extend(json.loads(l) for l in path.read_text(encoding="utf-8").splitlines())
        return out

    def count_for_run(self, stream: str, run_id: str) -> int:
        return sum(1 for r in self.read_all(stream) if r.get("_batch_run") == run_id)

    def fallback_dir(self) -> Path:
        return self.root / "_fallback"


def _sorted_limited(rows, sort, limit):
    for field, direction in reversed(list(sort or [])):
        rows = sorted(rows, key=lambda r: _sort_key(r.get(field)), reverse=direction < 0)
    return rows[:limit] if limit else rows


class SinkRefused(Exception):
    pass


class MongoSink:
    """Insert-only. Collections: archive_<stream>, archive_<stream>_batches (events), archive_<stream>_log."""

    # Read indexes. Created only by ensure_indexes(), which an administrator runs once; the runtime account does not need it.
    INDEXES = {
        "ffwc_observations": [("station_key", "observed_at"), ("table_date",), ("_batch_run",), ("revises",)],
        "ffwc_raw": [("fetched_at",)],
        "gfs_forecast_vintages": [("site_id", "fetched_at"), ("fetched_at",), ("_batch_run",)],
        "gfs_vintage_docs": [("site_id", "fetched_at"), ("fetched_at",), ("_batch_run",)],
        "gfs_noaa_runs": [("init_time",), ("available_at",), ("_batch_run",)],
        "ffwc_gaps": [("date",)],
    }
    INDEXES["ffwc_observations"] += [("observed_at",), ("station_key", "fetched_at")]
    INDEXES["gfs_vintage_docs"] += [("vintage_key",), ("site_id", "vintage_key")]
    # Log collections: newest-first reads and status counts.
    LOG_INDEXES = {"ffwc_fetch": [("fetched_at",), ("status",), ("sha256",)], "gfs_archive": [("fetched_at",), ("status",)],
                   "gfs_noaa_archive": [("fetched_at",)]}

    def __init__(self, uri: str, database: str, allow_remote: bool = False, **client_options):
        if database in PROTECTED_DATABASES:
            raise SinkRefused(f"protected database {database!r}")
        if ("mongodb.net" in uri or uri.startswith("mongodb+srv")) and not allow_remote:
            raise SinkRefused("remote MongoDB (Atlas) needs allow_remote: that is the owner's decision")
        from pymongo import MongoClient
        self.db = MongoClient(uri, serverSelectionTimeoutMS=8000, tz_aware=True, **client_options)[database]

    def existing(self, stream: str) -> dict[str, str]:
        """FULL READ of a collection. No collector uses it any more (TASK 07): use existing_ids / find."""
        return {d["_id"]: _line(d) for d in self.db[f"archive_{stream}"].find({})}

    def existing_ids(self, stream: str, ids) -> set:
        """Which of these ids are archived: one indexed _id lookup per 1,000 ids, returning only the ids. Covers the WHOLE
        history (no time window), so a backfill of old records is de-duplicated as well as today's."""
        out = set()
        for chunk in _chunks(dict.fromkeys(ids)):
            out |= {d["_id"] for d in self.db[f"archive_{stream}"].find({"_id": {"$in": chunk}}, {"_id": 1})}
        return out

    def find(self, stream: str, query: dict | None = None, fields=None, sort=None, limit=None) -> list[dict]:
        cursor = self.db[f"archive_{stream}"].find(query or {}, None if fields is None else {f: 1 for f in fields})
        if sort:
            cursor = cursor.sort(list(sort))
        if limit:
            cursor = cursor.limit(limit)
        return list(cursor)

    def distinct(self, stream: str, field: str, query: dict | None = None) -> list:
        return sorted((v for v in self.db[f"archive_{stream}"].distinct(field, query or {}) if v is not None), key=_sort_key)

    def count(self, stream: str, query: dict | None = None) -> int:
        return self.db[f"archive_{stream}"].count_documents(query or {})

    def estimated_count(self, stream: str) -> int:
        """Collection metadata count (no scan). Exact after a clean shutdown; use count() with a filter for exact windows."""
        return self.db[f"archive_{stream}"].estimated_document_count()

    def find_log(self, stream: str, query: dict | None = None, sort=None, limit=None) -> list[dict]:
        cursor = self.db[f"archive_{stream}_log"].find(query or {})
        if sort:
            cursor = cursor.sort(list(sort))
        if limit:
            cursor = cursor.limit(limit)
        return list(cursor)

    def count_log(self, stream: str, query: dict | None = None) -> int:
        return self.db[f"archive_{stream}_log"].count_documents(query or {})

    def ensure_indexes(self, streams=None):
        """Create the read indexes (non-unique; uniqueness comes from _id). Idempotent. Never drops anything. `streams` limits it."""
        for stream, specs in self.INDEXES.items():
            if streams is not None and stream not in streams:
                continue
            for fields in specs:
                self.db[f"archive_{stream}"].create_index([(f, 1) for f in fields])
            self.db[f"archive_{stream}_batches"].create_index([("run_id", 1)])
        for stream, specs in self.LOG_INDEXES.items():
            if streams is not None and stream not in streams:
                continue
            for fields in specs:
                self.db[f"archive_{stream}_log"].create_index([(f, 1) for f in fields])

    def batch_events(self, stream: str) -> list[dict]:
        return list(self.db[f"archive_{stream}_batches"].find({}))

    def add_event(self, stream: str, e: dict):
        self.db[f"archive_{stream}_batches"].insert_one(e)

    def append(self, stream: str, batch_name: str, records: list[dict]) -> int:
        """
        Insert-only. `started` is written first, `completed` only after every insert returned. A repeated _id is rejected by
        the database and counted as skipped, so a re-run or a second collector adds only what is missing.
        """
        from pymongo.errors import BulkWriteError
        if not records:
            return 0
        run_id = new_run_id(batch_name)
        self.last_run_id = run_id
        offered = stamp(records, batch_name, run_id)
        events = self.db[f"archive_{stream}_batches"]
        events.insert_one(event(stream, run_id, batch_name, "started", offered=len(offered), ids_digest=ids_digest(offered)))
        inserted = 0
        try:
            inserted = len(self.db[f"archive_{stream}"].insert_many(offered, ordered=False).inserted_ids)
        except BulkWriteError as error:
            if any(e["code"] != 11000 for e in error.details["writeErrors"]):
                self._try_event(stream, event(stream, run_id, batch_name, "failed", error="BulkWriteError (not a duplicate)"))
                raise
            inserted = error.details["nInserted"]
        except Exception as error:
            self._try_event(stream, event(stream, run_id, batch_name, "failed", error=f"{type(error).__name__}: {error}"[:300]))
            raise
        try:
            events.insert_one(event(stream, run_id, batch_name, "completed", inserted=inserted, skipped_existing=len(offered) - inserted))
        except Exception as error:
            raise PartialBatchError(f"records stored, manifest not: {error}", inserted, run_id) from error
        return inserted

    def _try_event(self, stream, e):
        try:
            self.db[f"archive_{stream}_batches"].insert_one(e)
        except Exception:
            pass

    def log(self, stream: str, record: dict):
        record = dict(record)
        record.setdefault("_id", f"{record.get('fetched_at')}|{record.get('status')}|{uuid.uuid4().hex[:6]}")
        self.db[f"archive_{stream}_log"].insert_one(record)

    def read_log(self, stream: str) -> list[dict]:
        return list(self.db[f"archive_{stream}_log"].find({}).sort("fetched_at", 1))

    def read_all(self, stream: str) -> list[dict]:
        return list(self.db[f"archive_{stream}"].find({}))

    def count_for_run(self, stream: str, run_id: str) -> int:
        return self.db[f"archive_{stream}"].count_documents({"_batch_run": run_id})

    def fallback_dir(self) -> Path:
        return Path(os.environ.get("ARCHIVE_FALLBACK_DIR", "data/archive/_fallback"))


def recover_batches(sink, stream: str, now: datetime | None = None, stale_after: timedelta = STALE_AFTER) -> list[dict]:
    """
    For every run that is `recovery_required`, count the records that carry its run id and add a `recovered` event stating
    the count found against the count offered. The original `started` event stays. Safe to repeat: a recovered run is skipped.
    """
    out = []
    for run_id, r in batch_states(sink.batch_events(stream), now, stale_after).items():
        if r["state"] != "recovery_required":
            continue
        found = sink.count_for_run(stream, run_id)
        e = event(stream, run_id, r["batch"], "recovered", found=found, offered=r.get("offered"), complete=(found == r.get("offered")))
        sink.add_event(stream, e)
        out.append({"run_id": run_id, "found": found, "offered": r.get("offered")})
    return out


def verify_manifests(sink, stream: str) -> list[dict]:
    """Findings: a completed run whose recorded `inserted` differs from the records carrying its run id."""
    problems = []
    for run_id, r in batch_states(sink.batch_events(stream)).items():
        if r["state"] == "completed":
            found = sink.count_for_run(stream, run_id)
            if found != r.get("inserted"):
                problems.append({"run_id": run_id, "claimed": r.get("inserted"), "found": found})
    return problems
