# TASK 06: archive defect remediation, data integrity and restore validation

Date: 2026-12-15. Worktree `rescue-assignments` (HEAD `ae07fbd`). **Local implementation and isolated tests only.**
Nothing was committed, pushed, merged or deployed. No production database, Atlas account, scheduler or credential was touched.

## 1. Executive summary

The defects TASK 05 named are fixed and tested on both sinks:
- **FFWC revisions:** a revision now has a deterministic identity, so a repeated revision is stored once. The two TASK 05 expected-failure tests now pass.
- **Collector failures:** they stay visible. The first error is never hidden by a later one, and a log-write failure goes to a fallback file (or stderr if the file cannot be written).
- **Batches:** they have explicit append-only states, so a crashed batch is identifiable and is never reported as complete.
- **Concurrency:** two collectors running at once did not create duplicates in the tests. MongoDB used separate clients in threads; the file sink used separate processes on one machine.

New in TASK 06:
- **Dedicated accounts:** a least-privilege account design, tested on a disposable MongoDB with authentication. The archive account is truly insert-only: `find` and `insert` on named collections, and nothing else.
- **Backup and restore:** a tool, with a successful restore, failure-case tests, and a demonstration that the backup order guarantees consistency while collectors keep writing.
- **Storage:** a measured comparison of the two GFS storage shapes. One document per site and forecast vintage is about 20 times smaller and lossless.

Final state:
- Archive suite: **158 passed**.
- Full backend suite: **824 passed, 1 deselected (known date-dependent test), 0 failed**.

Production activation remains **not authorised** and is still blocked by the owner decisions listed in section 14.

## 2. Initial inspection and defects verified against the code (before any change)

| # | TASK 05 claim | Verified in code | Finding |
|---|---|---|---|
| D1 | The same revised FFWC reading is stored again each run | yes | The comparison was against the *original* text only, and the revision id contained the fetch time. Baseline run: 2 xfailed. |
| D2 | `ffwc.collect` can raise if its own log write fails | **partly wrong, and worse** | File sink: `sink.log` was unguarded, so the call raised (the claim). **Mongo sink: `log()` swallowed every exception (`except: pass`)**, so a failed log write was silently lost and the run still reported `ok`. |
| D3 | The workflow uses the application's full-rights `MONGODB_URI` | yes | It was used for both reading and writing, and passed on the command line. |
| D4 | Batch manifest | **gap not named in TASK 05** | One manifest row was written *after* the insert, with no "started" record. A crash mid-batch left no trace that a batch had been attempted. |
| D5 | File-sink concurrency | **not named in TASK 05; found by reading the code** | "Read what exists, then write" ran without a lock, so two processes could both write the same records. This was found by inspection; I did not demonstrate it on the old code. |
| D6 | GFS data shape | **TASK 05 description was wrong** | The local archive is 64 sites × 4 daily vintages × 96 hours. The 28 distinct `fetched_at` values are the times of 7 site groups a day, not 7 vintages a day. The planning estimate of ~4.1 MB/day is still consistent with the measurement (4.19 MB/day, section 7). |
| D7 | Same batch name on the file sink raised `FileExistsError` | yes (by design in TASK 04) | Combined with the new locking, this would block a legitimate second writer. |

**Baseline test results**, recorded before any TASK 06 code change was imported:
- Full suite, `pytest -q --deselect tests/test_api_satellite_observations.py::test_rows_are_valid_shares_in_date_order`: **729 passed, 2 xfailed, 1 deselected**.

## 3. Changes implemented

Changed:
- `app/modules/hydro_archive/sinks.py`: rewritten. It adds:
  - batch events and states, `recover_batches` and `verify_manifests`;
  - a file lock and dedup-under-lock for the file sink;
  - `PartialBatchError`, `FallbackReporter` and `safe_log`;
  - Mongo logs that raise instead of being swallowed;
  - `ensure_indexes(streams)`, plus new indexes on `_batch_run` and `revises`;
  - support for the compact GFS shape.
- `app/modules/hydro_archive/ffwc.py`: deterministic revision ids, revision detection against every known text, and the hardened `collect` with statuses `ok | degraded | failed | unparsed | storage_failed`. `status_report` now shows degraded runs and fallback entries.
- `app/modules/hydro_archive/gfs.py`: logging that cannot raise, and the compact shape (`compact`, `expand`, `series_as_of_compact`, `vintage_doc_id`).
- `scripts/archive/_common.py`: `--sink-uri-env`, `uri_from`, and an explicit `--ensure-indexes` (an administrator step).
- `scripts/archive/archive_gfs_vintages.py`: `--source-uri-env`, and exit 1 unless the status is `ok`.
- `scripts/archive/run_daily_archive.py`: passes the new options through.
- `.github/workflows/archive-hydro.yml`: dedicated secrets passed as environment variables. It is still dispatch-only.

New:
- Library: `app/modules/hydro_archive/backup.py`.
- Scripts: `scripts/archive/backup_archive.py`, `restore_archive.py`, `provision_archive_access.py` and `measure_storage_shapes.py`.
- Test helper: `tests/archive_mongo.py`, a private disposable MongoDB for the archive tests.
- Tests: `tests/test_archive_identity.py`, `test_archive_failures.py`, `test_archive_concurrency.py`, `test_archive_storage_shapes.py`, `test_archive_permissions.py` and `test_archive_backup_restore.py`.

Tests deliberately changed:
- **TASK 05 expected failures:** the two expected-failure markers were removed (the defect is fixed).
- **Status renamed:** storage failures are now reported as `storage_failed` instead of `unparsed`, which is the more accurate name. The three affected assertions were updated.
- **Batch-name test:** it was rewritten, because a repeated batch name now gets the next file name instead of raising.
- **Manifest test:** it now checks the event model.

Nothing else in the repository was changed: no model, API, alert, SOS or frontend file. The production model hash is unchanged (`dc6e76c9…`).

## 4. FFWC identity and revision strategy

- **Source fields available:** the page gives a station name, river, basin, danger level, two date columns (06:00) and the reading text. There is no station ID and no coordinate.
- **Observation identity:** `ffwc-name:<slug(station name)>|water_level|observed|<observed_at UTC>|ffwc-public-table`. That is the station plus the **source** time, and it contains no collection time.
- **Revision identity:** `<observation id>|rev|<first 16 hex of sha256(exact source text)>`. It is deterministic: the same revised text gives the same id on any run, in any process and on any machine. It contains no clock and no random part.
- **Detection:** the collector gathers every text already stored for an observation, whether as the original or as a revision. Each text it has not seen before becomes one new revision record. A text it has already seen adds nothing.
- **Fields kept on every record:** source time, collection time, `revises`, `previous_value_raw` (the most recently stored text) and the quality flags. Revisions also get `REVISED_SOURCE_VALUE`, and `SUSPECT_ZERO` is kept. A suspect or missing value stays `value: null`.
- **Uniqueness:** enforced by the database through `_id` in MongoDB, and under a file lock in the file sink.

Documented ambiguities:
- **A→B→A:** the return to A is stored as nothing new. The sequence is still recoverable from the raw pages (one per distinct page) and the fetch log.
- **Name normalisation:** names that normalise to the same slug in one page (for example "Chak-Rahimpur" and "Chak Rahimpur") make the page fail with `STATION_NAME_DUPLICATE`. They are never merged, but such a page would stop collection until it is resolved.
- **Renames:** the FFWC page has no station ID, so a renamed station starts a new series.
- **Ordering:** `previous_value_raw` follows collection order. It is not a source-certified order.

Tests covering all of this: `tests/test_archive_identity.py`, 24 tests across both sinks.

## 5. Failure-handling improvements

**Stages:** the collector tracks each stage separately: `fetch`, `raw_store`, `raw_manifest`, `parse`, `observations_store`, `observations_manifest` and `log`. Each error is appended in the order it happened, and `error` is always the **first** one.

**Statuses:**
- Only `ok` means success.
- `degraded` means the data is stored but a manifest or log write failed.
- `storage_failed` means a record could not be stored; a retry is safe.

**Fallback:** a log write that fails goes to `<archive>/_fallback/failures.ndjson`, written with fsync. If that also fails, the line goes to stderr with the `ARCHIVE-FALLBACK` prefix. `status_report` counts the fallback entries.

**Exit codes:** the scripts exit 1 for anything but `ok`.

**Raw-page failure:** observations are still attempted after the raw page fails to store, so no data is lost. The run stays `storage_failed`, and the next run stores the missing page.

Tests (`tests/test_archive_failures.py`, 18 tests across both sinks) cover:
- raw page failure;
- observation failure;
- manifest failure, including a real failure of the file sink's manifest write;
- log failure;
- source failure plus log failure;
- all storage failures together with a log failure;
- a fallback that cannot write;
- the status report.

They also check that the collector never raises and that existing records stay intact.

## 6. Concurrency and partial-batch recovery

**Batch states**, kept as append-only events in `archive_<stream>_batches` (Mongo) or `<stream>/manifest.ndjson` (file):
- **Written by the collector:** `started` is written first, with the number of records offered and a digest of their ids. `completed` is written after every record is durable, with counts inserted and skipped. `failed` is written if the write raised.
- **Derived:** a run with `started` but neither `completed` nor `failed` counts as `in_progress` while younger than 30 minutes and `recovery_required` after that.
- **Written by `recover_batches`:** a `recovered` event that states how many records it found against how many were offered, plus `complete: true/false`. It never marks a crashed run as `completed`.

Every record carries `_batch` and `_batch_run`. `verify_manifests` checks that each completed run's `inserted` count equals the number of records stamped with its run id.

No state needs an update operation. That is what keeps the account insert-only.

| Scenario (tests/test_archive_concurrency.py) | Evidence |
|---|---|
| Two Mongo collectors, same observations, released together by a barrier, 15 rounds | 90 records, 90 unique ids; completed manifests sum to 90; `verify_manifests` clean |
| Two Mongo collectors, same revision, simultaneously | one revision record |
| Three file-sink **processes**, same page, released by a barrier, 6 rounds | 36 records, no duplicate line; manifests clean |
| Two collectors, same batch name, same records | one inserted 20, the other 0; two distinct runs, both `completed` |
| A collector paused after classifying; a restart completes; then the first resumes | 6 unique records; completed `inserted` values are [0, 6] |
| Mongo crash (process-death simulation) after 3 of 6 records | the run is `recovery_required`; 3 records are kept; the retry adds the other 3; `recovered` reports `found 3 / offered 6, complete false`; repeating recovery changes nothing |
| File crash before rename | the temp file is visible, no half batch is readable, the run is `recovery_required`; the retry completes |
| A young unfinished run | `in_progress`; recovery does not touch it |
| Write order | `started` → records → `completed` (spied) |

**Limits:** the file sink is protected across processes on one machine (`flock`). Two machines writing to one shared folder were **not tested**, and `flock` on network filesystems is unreliable. Concurrency safety is demonstrated only for the configurations listed above.

## 7. Storage architecture assessment

These are the **planning estimates** for the current per-site-hour shape: about 4.1 MB/day and about 1.5 GB/year.

**Measured** with `scripts/archive/measure_storage_shapes.py` on a disposable local database, loading the real local archive. The sample is 4 vintage days, 64 sites, 24,576 records, so these are sample measurements, not production growth.

| | Per site-hour (as built) | Per site and vintage (recommended) |
|---|---|---|
| Documents | 24,576 | 256 (96 hours each) |
| Average document size | 640 B | 2,876 B (largest 2,814 B in BSON, versus the 16 MB limit) |
| Data + indexes (uncompressed) | 15.7 MB + 1.0 MB, i.e. **4.19 MB/day, about 1.53 GB/year** | 0.74 MB + 0.09 MB, i.e. **0.21 MB/day, about 0.08 GB/year** |
| On disk (WiredTiger compressed) + indexes | about 0.25 GB/year | about 0.02 GB/year |
| Index share | about 6% | about 13% (small-sample page minimum dominates) |
| Lossless round trip | n/a | yes (all 24,576 ids, values, leads and flags; tested) |

**Recommended schema** (`archive_gfs_vintage_docs`), with an example document:

```json
{"_id": "gfsvin|<site>|20261212T033320562000Z|20261212T0000Z|96", "site_id": "<site>", "fetched_at": "2026-12-12T03:33:20.562Z",
 "valid_times": ["2026-12-12T00:00Z", "... 96 hourly times"], "precipitation_mm": [0.0, null, "..."],
 "unit": "mm", "accumulation": "1 h, the hour ending at valid_time", "kind": "forecast", "model_run_time": null,
 "issue_time_basis": "fetched_at (the API does not report the model run time)", "source": "GFS (NOAA NCEP) via Open-Meteo GFS API",
 "grid_location": {"lat": 0, "lon": 0}, "source_run_id": null, "_batch": "...", "_batch_run": "..."}
```

**Identity and uniqueness:**
- `_id` = site + fetch time + first valid hour + number of hours. It is unique through `_id`.
- The last two parts mean a vintage that arrives in two parts becomes two documents, rather than the second part being rejected and lost (tested).
- A re-read with more hours is another document. Readers merge parts by valid time.

**Indexes:** `(site_id, fetched_at)`, `(fetched_at)`, `(_batch_run)`, and `_batches.run_id`.

**Query patterns verified with explain (IXSCAN):**
- newest vintage for a site at or before T;
- all sites on a date;
- the records of one run;
- FFWC: one station's series, one day's table, all revisions, the revisions of one observation, the records of one run.

**Retention:** keep everything. Deletion is a manual, approved action, taken with a backup first. The code never deletes.

**Backup and restore cost:** measured on the same real sample (24,576 + 256 + 232 + 1 records):
- backup 1.5 s, 19.6 MB;
- restore 2.4 s;
- full verification 15.6 s.

Verification makes one lookup per document, so on a year of the per-hour shape (about 2.2 M documents) it would take tens of minutes. With the compact shape it stays small.

**Remaining scaling risks:**
1. `MongoSink.existing()` loads a whole collection on every run. That is fine for FFWC (about 42 k records a year), but heavy for GFS within a year. It should be limited to a time window.
2. Verification time grows linearly with the number of documents.
3. Whether Atlas counts compressed or uncompressed size against a tier limit was **not verified**.
4. The compact shape is **implemented and tested on disposable data only**. The live `archive_gfs_vintages.py` still writes the per-hour shape; switching it is an owner decision (section 14).

## 8. Database permission design and test results

Design (`scripts/archive/provision_archive_access.py`, run by an administrator):
- **Separate database:** the archive gets its own database (recommended name `rokkha_archive`). Custom roles in MongoDB cannot match collection-name patterns, so a separate database is the clean boundary.
- **`archive_writer_role`:** only the actions `find` and `insert`, on an explicit list of `archive_*` collections (records, `_batches`, `_log`, `archive_restore_state`). It has no update, remove, createIndex, createCollection, drop or dropIndex, and no access to any other collection or database.
- **`archive_source_reader_role`:** `find` on `climate_shield.rain_forecast_hourly` only.
- **Collections and indexes:** created by the administrator, so the runtime account needs neither.
- **Is it truly insert-only?** Yes, and the tests show it: no workflow step needs an update or a delete, because batch states are append-only events and logs are inserts.
- **Credentials:**
  - They are loaded only from environment variables (`--sink-uri-env`, `--source-uri-env`, `ARCHIVE_BACKUP_URI`, `ARCHIVE_RESTORE_URI`).
  - The workflow now uses the secrets `ARCHIVE_MONGODB_URI` and `ARCHIVE_SOURCE_MONGODB_URI`, which do not exist yet.
  - Passwords come from the environment and are never printed. Test passwords are random and wrapped so they print as `<secret>`.

Tests (`tests/test_archive_permissions.py`, 8 tests): a disposable `mongo:8.2` container started with `--auth` on a free local port and removed afterwards.

| Check | Result |
|---|---|
| Collector end to end as `archive_writer` (insert, repeat, revision, GFS) | passes |
| Status report with find only | passes |
| update / replace / delete / delete_many / drop on records, events, logs | **denied (code 13)**, record unchanged |
| createIndex, dropIndexes, createCollection, dropDatabase, insert into an unlisted `archive_new_unlisted` | **denied** |
| Unrelated collection in the archive database; application collections; the source collection; `admin.system.users` | **denied** |
| Source reader: find on `rain_forecast_hourly` | allowed; insert/update/delete and any other collection **denied** |
| Administrator-made indexes and collections exist; provisioning is repeatable (and rotates passwords) | passes |

**Not verified:** the same privileges on Atlas, where custom roles are set in the Atlas UI or API. Nothing was created on Atlas.

## 9. Backup and restore procedure and evidence

Commands (exact; URIs only through environment variables):
```bash
cd Backend
export ARCHIVE_BACKUP_URI='<archive reader/admin URI>'          # never on the command line
python scripts/archive/backup_archive.py --database rokkha_archive --out /backups/archive-2026-12-15
python scripts/archive/restore_archive.py --backup /backups/archive-2026-12-15 --database x --check-only   # verify files only
export ARCHIVE_RESTORE_URI='<URI of a server holding an EMPTY target database>'
python scripts/archive/restore_archive.py --backup /backups/archive-2026-12-15 --database rokkha_archive_restore_test
```
The restore exits 0 only if the restore completed **and** every verification check passed.

**`mongodump`/`mongorestore`:** they could be used instead, but they were **not exercised**. Their consistency without `--oplog` (which needs a replica set) is not proven here.

**Consistency while collection continues:**
- Collectors write records first and `completed` last, and records are never deleted.
- The backup copies, for each collection kind, the **batch events first**, then logs, then records. So every `completed` event in a backup has its records in that backup.
- The restore inserts in reverse order (records, then logs, then events). So an interrupted restore never shows a completed batch without its records.
- The backup is written to `<name>.partial` and renamed last, with a `BACKUP_COMPLETE` marker and a sha256 and record count per file.
- The restore checks all of that before touching the target, and refuses any target database that already holds a collection.

Evidence (`tests/test_archive_backup_restore.py`, 21 tests, disposable databases):

| Required test | Result |
|---|---|
| Successful backup; restore into an empty database | passes; `verify_restore` returns no findings; every collection count equal |
| Revision relationships, batch manifests, batch-to-record links, source snapshots, indexes | passes (2 revisions resolve; `previous_value_raw` preserved; all runs `completed`; every record's run present; 3 raw pages; station/run indexes present) |
| Representative values and timestamps | every document identical, compared field by field with timezone-aware dates |
| Historical queries after restore | same answers before and after: as-of rain series, the FFWC station series with its revisions, the latest NOAA run as of a time, table dates |
| Missing folder, no completion marker, corrupt file, truncated file, missing file, unreadable manifest | refused **before** the target is touched (target stays empty) |
| Interrupted restore | detected (`started` without `completed`); verification reports it; a repeat restore over the debris is refused; after the operator drops the scratch database a clean restore passes |
| Interrupted at 1, 2,000 and 5,000 records | no completed batch without its records at any cut |
| Repeat restore | refused; target unchanged |
| Restore over the source database or any non-empty database; `hydro_check`; Atlas | refused |
| Restore that lost a record or a changed value | verification detects `count`, `ids` and `document_differs` |
| **Concurrent write during backup**: a batch commits in the middle (deterministic hook) | events-first backup: verification clean |
| **Negative control**: records-first order with the same hook | verification finds `manifest_vs_records` (a completed batch without records), which shows that the order matters |
| CLI round trip; URI never in output; second restore refused | passes |
| Collector script with source and sink URIs from named environment variables | passes; URI not printed; second run adds 0; an unset variable stops with a clear message |

Real-sample run (section 7): backup 1.5 s, restore 2.4 s, verification 15.6 s, **0 findings**.

## 10. Final test results (final code state)

Every run below used the final code, and runs were sequential (no two pytest sessions at once).

The archive tests use a **private disposable MongoDB container** (`tests/archive_mongo.py`), started once per pytest process and removed at exit. The reason: during this task, the shared test server (`rokkha-test-mongo`, open-file limit 1024, hundreds of files already) **crashed five times** under the archive tests. MongoDB aborted on "Too many open files" while creating collections or indexes, and Docker restarted it each time. After the move, the shared server did not restart again (restart count stayed 5 through every final run). No data in other databases on that server was touched by these tests, but the crashes interrupted that server; anyone else using it at those moments would have seen dropped connections.

| Step | Command (from `Backend/`) | Result |
|---|---|---|
| 1 FFWC identity and revisions | `pytest tests/test_archive_identity.py -q` | 24 passed |
| 2-3 File and Mongo sink idempotency (TASK 04/05 suites incl. the former xfails) | `pytest tests/test_archive.py tests/test_archive_foundation.py tests/test_archive_recovery.py -q` | 65 passed |
| 4 + 6 Concurrency and partial batches | `pytest tests/test_archive_concurrency.py -q` | 11 passed (warnings: `fork()` in a multi-threaded process, from the multiprocess test) |
| 5 Collector failures | `pytest tests/test_archive_failures.py -q` | 18 passed |
| 7 Storage and schema | `pytest tests/test_archive_storage_shapes.py -q` | 11 passed |
| 8 Restricted credentials | `pytest tests/test_archive_permissions.py -q` | 8 passed (needs Docker; skipped otherwise) |
| 9 Backup and restore | `pytest tests/test_archive_backup_restore.py -q` | 21 passed |
| 10 Archive suite together | `pytest tests/test_archive*.py -q` | **158 passed**, 0 failed, 0 skipped, 0 xfailed |
| 11 Full backend | `pytest -q --deselect tests/test_api_satellite_observations.py::test_rows_are_valid_shares_in_date_order` | **824 passed, 1 deselected, 0 failed** (3 min 59 s) |
| 12 Frontend | not run | no frontend file was changed in this task |

The deselected test is the known date-dependent `test_rows_are_valid_shares_in_date_order`, deselected in every run since TASK 01.

An earlier full run of this task was stopped on purpose, before it finished, because I then changed the scripts. Its partial output is not used as evidence.

## 11. Secret exposure audit

What was scanned: every file under `Backend/data/{archive,hydro,forecasting}`, `Backend/{app,scripts,tests}`, `.github`, `docs`, the data package's scripts and metadata, and this session's scratch folder. The patterns covered Groq, GitHub, AWS and Google keys, private keys, `sk-` keys, and MongoDB URIs with passwords for non-local hosts.
- **0 files** with a match.
- `Backend/.env` is git-ignored and untracked.
- `Frontend/.env.production` is tracked; it holds one public API URL and no key.
- Git history (all branches) has no `gsk_` string.

**Finding: the local session transcript, high severity for that file.**
- The transcript `~/.claude/projects/-home-younus-Rokkha/1f6d754e-…jsonl` contains **7 occurrences of a full-length (56-character) Groq key**. I counted lengths only and printed nothing.
- It is a local file outside the repository and is not in git.
- TASK 03 reported only "the start of the key"; this audit shows the full key is present in the transcript.
- **Recommendation: rotate the Groq key**, i.e. revoke it in the Groq console, create a new one, and put it only in `Backend/.env` and the Render environment. Also consider deleting or redacting that transcript.
- I did not change the transcript, which is historical evidence, and did not open any account settings.
- No MongoDB, GitHub or other credential was found in reports, logs, test outputs or new files.

## 12. Remaining limitations

- The compact GFS shape is not wired into the collector (owner decision).
- `MongoSink.existing()` loads whole collections (scaling).
- Two machines sharing one file-sink folder were not tested.
- Atlas role behaviour, Atlas storage accounting and `mongodump` were not verified.
- FFWC: no station IDs, so renames split series; same-slug station names block a page; A→B→A is not a new record; a missed day can be recovered only within the page's 2-day window.
- `previous_value_raw` follows collection order.
- Restore verification is slow at large scale.
- `status_report` and `existing` read whole streams.
- NOAA: the init-time finding covers the 14 examined pilot runs plus HEAD-checked dates only. GRIB files and the UNOSAT shapefile remain absent from the package, and their checksums are **not** verified.
- Station links: 223 candidates, **0 verified**. Unchanged.

## 13. Consolidated challenge review

| # | Challenge | Verdict | Evidence / limitation |
|---|---|---|---|
| 1 | Can duplicate FFWC revisions still enter? | **PASS** | Deterministic revision id plus DB-enforced `_id`; repeat and concurrent-revision tests on both sinks. |
| 2 | Can two distinct observations share an identity? | **PARTIAL** | Different stations and dates tested distinct. Two *real* stations whose names collapse to one slug would share a key; the page is rejected (not merged), which blocks collection. FFWC gives no ID to do better. |
| 3 | Can a revised reading overwrite history? | **PASS** | No update path in either sink; the account is denied update; the original is unchanged after a revision. |
| 4 | Can concurrent collectors introduce duplicates? | **PARTIAL** | PASS for MongoDB (threads, separate clients) and the file sink (processes, one machine). Multi-machine file sink not tested. |
| 5 | Can failures vanish when logging also fails? | **PASS** (one residual) | Fallback file, then stderr; status never `ok`; first error kept. Residual: if the file *and* stderr both fail, the result says `fallback: lost` and the run still exits 1. |
| 6 | Can partial batches be mistaken for complete? | **PASS** | `completed` written only after records; crash tests on both sinks; recovery writes `recovered` with `complete: false`. |
| 7 | Can a backup omit manifests or snapshots? | **PASS** | Every `archive_*` collection is listed at backup time; counts and checksums per file; restore verification compares per collection. A collection created *during* a backup would be missed until the next one. |
| 8 | Can a restore look successful while data is missing? | **PASS** | The CLI verifies (counts, id digests, every document, indexes, manifests, revision links) and exits non-zero; lost-data test detected. |
| 9 | Can the archive account modify or delete unrelated data? | **PASS** (disposable server) / **NOT VERIFIED** on Atlas | Code-13 denials tested; Atlas not touched. |
| 10 | Are init, retrieval and valid times distinguishable? | **PASS** | NOAA: `init_time`, `available_at`, `retrieved_at`, `valid_time` separate. Open-Meteo: `model_run_time: null`; retrieval is never called run time. |
| 11 | Are indexes sufficient for expected queries? | **PASS** for the listed queries | IXSCAN verified. `existing()` and `status_report` still scan whole streams. |
| 12 | Does the storage estimate include indexes and metadata? | **PARTIAL** | Measured data + indexes + batch events on a 4-day sample; logs and raw pages estimated from TASK 05. Not production growth. |
| 13 | Remaining race conditions? | **PARTIAL** | `previous_value_raw` can reflect either of two simultaneous revisions; an index or collection created by an admin during a run; multi-machine file sink. No duplicate or loss race found. |
| 14 | Silent data-loss scenarios? | **PARTIAL** | None silent in code paths tested. Known source-side losses are visible, not silent: more than 2 missed FFWC days, a blocked page, A→B→A not a new record. |
| 15 | Can recovery be repeated safely? | **PASS** | `recover_batches` is idempotent (tested); restore refuses non-empty targets (tested); collector retries are idempotent. |

Defects found during the review and fixed in this task (each with a regression test):
1. A missing `revises` index (added; explain test).
2. Same-name batch collisions under the new lock (next file name; test).
3. Timezone-naive dates in backup files making restored documents compare unequal (timezone-aware decoding; the comparison test now passes).
4. The test design that crashed the shared test server (moved to a private container; shared-server restart count stable through every final run).

## 14. Production activation blockers (each needs your approval)

1. **GFS storage shape:** choose it, and if you take the compact shape, approve wiring it into `archive_gfs_vintages.py`. The current shape is about 1.5 GB a year.
2. **Archive database:** choose the target (recommended: a separate `rokkha_archive` database).
3. **Accounts:** an administrator creates `archive_writer` and `archive_source_reader` on Atlas, with the privileges in section 8 (Atlas UI or API).
4. **Secrets:** add `ARCHIVE_MONGODB_URI` and `ARCHIVE_SOURCE_MONGODB_URI` to the repository secrets.
5. **Backup:** choose the location and schedule, and do one restore test against an empty scratch database on the real server.
6. **Groq key:** rotate it (section 11).
7. **Workflow:** merge it to `production`, then do a first manual run with `confirm_remote_write`.
8. **Timer:** create the cron-job.org job (05:00 UTC) and its token.
9. **`existing()` scan:** decide whether to cap it before the first year, which is recommended.

## 15. Exact next recommended task

**TASK 07: switch the GFS archive to the compact shape and window `existing()`.**
- Wire `gfs.compact` into `archive_gfs_vintages.py` (new stream `gfs_vintage_docs`).
- Bound `MongoSink.existing()` and `status_report` to a time window, with tests.
- Then run a full dry rehearsal of the activation checklist against a **scratch** Atlas-like server with the restricted accounts: provision, collect, repeat, back up, restore and verify. It must use no production data and no production credentials.

This removes blocker 1 and the main scaling risk before anyone approves production activation.
