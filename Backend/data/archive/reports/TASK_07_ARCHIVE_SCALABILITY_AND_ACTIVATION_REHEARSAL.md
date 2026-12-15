# TASK 07: GFS integration, archive scalability, FFWC data integrity and activation rehearsal

Date: 2026-12-15. Worktree `rescue-assignments` (HEAD `ae07fbd`). **Local implementation and isolated tests only.**
Nothing was committed, pushed, merged or deployed. No production database, Atlas account, scheduler, external job or
credential was touched. Production activation remains **not authorised**.

## 1. Executive summary

- **Compact GFS storage is wired into the real collector.** `archive_gfs_vintages.py` now writes one document per site and vintage, and never stores an hour twice.
  - Readers work across both shapes.
  - Migration from the old shape is additive and resumable. On a copy of the real local archive it reconciled all 24,576 hours with 0 mismatches, and as-of answers were identical in 448 of 448 comparisons.
  - Rollback is one command option.
- **Whole-collection reads are gone from every collector path.** On a 3,000,700-record synthetic archive, a collection run takes 31 ms and sends 3 queries to the records. It examines 100 documents, and Python memory peaks at 0.94 MB. The old path took 54 s to read the same archive.
- **Historical de-duplication is complete.** It relies on the database-enforced `_id` and on indexed lookups of exactly this run's ids over the whole history. There is no recent-only window.
- **FFWC revisions now keep every observed state.** A→B→A is stored as 3 events, chained by transition ids. A run interrupted between two pages is recovered from the stored raw pages.
- **FFWC identity:**
  - The concepts are now separated: source observation identity, internal station entity, and matching status.
  - Name collisions no longer block a page.
  - Renames are reported as unverified candidates and never merged.
  - The public page carries no station id (checked).
- **Missing days are detected, classified and recorded.** A backfill path exists for operator-supplied saved pages. The public page itself offers only yesterday and today.
- **Activation rehearsal: 28/28 steps passed** on a disposable `mongo:8.2 --auth` server with restricted accounts, using only the real scripts.
  - The rehearsal **found a real restore defect** (empty provisioned collections were not restored). It was fixed with a regression test.
  - It also showed that backup needs `listCollections`, which the insert-only writer lacks. A read-only backup account was added and tested.
- **Final tests** (section 16): archive suite 239 passed; full backend 905 passed, 1 deselected (the known date-dependent test), 0 failed.

## 2. Initial baseline and verified defects

Inspected first:
- `git status`: branch `rescue-assignments` at HEAD `ae07fbd`, 68 changed or untracked entries.
- The TASK 05 and TASK 06 reports.
- `sinks.py`, `ffwc.py`, `gfs.py`, `gfs_noaa.py` and `backup.py`, every script and the workflow.
- Every caller of `existing()`, `read_all()` and `status_report()`.

Baseline: `pytest tests/test_archive*.py` gave **158 passed**, before any change.

| # | Reported issue | Verified in code | Evidence |
|---|---|---|---|
| V1 | Compact GFS not used by the collector | yes | `archive_vintages` wrote only `gfs_forecast_vintages`. `compact()` was called only by tests and the measurement script. |
| V2 | `existing()` full scan | yes, in **three** collectors | FFWC (twice per run: observations and raw pages), GFS and NOAA all called `sink.existing(...)`, which loads every document of the stream. |
| V3 | Status reporting loads everything | yes | `ffwc.status_report` read the whole log and every record (`read_all`). |
| V4 | Jump and new-station checks load everything | yes (not in TASK 06) | `collect` called `read_all(STREAM)` on every run for the quality comparison. |
| V5 | A→B→A loses the third state | yes | It was asserted by a TASK 06 test (`test_return_to_an_earlier_text_is_not_a_new_text`). |
| V6 | Name collision fails the whole page | yes | `STATION_NAME_DUPLICATE` had severity `error`, so the page was `unparsed`. A TASK 06 test asserted it. |
| V7 | Days lost after more than 2 missed runs | yes | The page holds two columns only. There was no gap record and no backfill path. |
| V8 | FFWC station ids | **none exist on the page** | The saved public page (65,988 bytes) has one `id` attribute (`mainContent`), no data attributes and no station-code tokens. |

Existing protections kept:
- Insert-only sinks.
- Database-enforced `_id`.
- Batch events and recovery.
- The fallback reporter.
- Restricted roles.
- Backup ordering.

Schema contracts kept:
- The FFWC observation `_id` format.
- The hourly GFS id `site|fetched_at|valid_time`.
- The `revises` link.
- Every TASK 04-06 field.

Migration risks found:
- **No application code reads the archive.** The app reads `rain_forecast_hourly`, not `archive_*`. The only consumers are `build_series_as_of`, `coverage`, the backup tool and the measurement and test code.
- Archived history in the flat shape must stay readable.

## 3. Changes implemented

**Library**

| File | Change |
|---|---|
| `app/modules/hydro_archive/sinks.py` | Bounded query API on both sinks: `existing_ids`, `find`, `distinct`, `count`, `estimated_count`, `find_log`, `count_log`. `matches()` gives the file sink MongoDB-style filters. New indexes: FFWC `observed_at` and `(station_key, fetched_at)`; GFS `vintage_key` and `(site_id, vintage_key)`; `ffwc_gaps.date`; log `fetched_at`, `status` and `sha256`. `last_run_id`. `existing()` kept, but no collector uses it. |
| `app/modules/hydro_archive/gfs.py` | `archive_vintages(shape="compact"\|"flat")`; the compact schema with explicit provenance fields; `hour_id` and `vintage_key`; `_append_compact`, which stores only hours not yet stored. Readers: `latest_vintage_as_of`, `vintage_hours` (merges both shapes and reports conflicts), `load_series_as_of`, `all_hours`. `cumulative_mm`, which is derived. `migrate_flat_to_compact` and `reconcile_shapes`. |
| `app/modules/hydro_archive/ffwc.py` | `station_identities`, and identity fields on every record. Transition-based revision events: `transition_id`, `latest_states`, `split_new_and_revisions(as_of=)`, `known_events`, `revision_history`. A bounded `collect`, with a recent window used for quality checks only. `backfill_snapshot`, `replay_raw_pages`, `gap_report`, `record_gaps` and `identity_report`. `status_report` is now bounded. Name collisions are now a warning. |
| `app/modules/hydro_archive/gfs_noaa.py` | `archive_runs` uses `existing_ids` and an init-time `$in` query instead of the full read. |
| `app/modules/hydro_archive/backup.py` | `ffwc_gaps` added to the streams. **Restore now creates empty collections** (defect found by the rehearsal). |

**Scripts**

| File | Change |
|---|---|
| `scripts/archive/archive_gfs_vintages.py` | `--shape compact\|flat`. Compact is the default; flat is the rollback. |
| `scripts/archive/collect_ffwc_daily.py` | `--source-url` (for rehearsals), `--replay` (recovery) and `--gaps` (record gaps). |
| `scripts/archive/provision_archive_access.py` | Optional read-only `archive_backup_reader`, with find, listCollections and listIndexes on the archive database only. |
| NEW `scripts/archive/measure_query_scaling.py` | Scaling measurement. Disposable local database only. |
| NEW `scripts/archive/rehearse_activation.py` | The full isolated activation rehearsal (section 14). |

**Tests**

New files:
- `test_archive_gfs_compact.py`: 37
- `test_archive_ffwc_history.py`: 35
- `test_archive_scale.py`: 8

Changed on purpose, each because the required behaviour changed:

| Test | What changed | Why |
|---|---|---|
| `test_archive_identity.py::…return_to_an_earlier_text…` | Now asserts 3 states, not 2 | §7 of the brief |
| `…names_collapse_to_one_key…` | Now asserts the page is archived with separate keys, not rejected | §5 |
| `…independently_identifiable` | Now checks the transition id | New revision identity |
| `test_archive.py::test_quality_checks` | Asserts `STATION_NAME_COLLISION` instead of `…_DUPLICATE` | Name collisions are now a warning |
| Three GFS tests in `test_archive.py` and two in `test_archive_recovery.py` | Assertions unchanged; they read through `gfs.all_hours()` or the compact stream | The collector writes the compact shape |
| The CLI test in `test_archive_backup_restore.py` | Now asserts the collector wrote **compact** documents and no flat rows | Compact shape is the default |

Regression test added: `test_empty_provisioned_collections_are_restored_too`.

During editing, two identity tests (`test_different_stations_do_not_collide` and `test_revision_keeps_suspect_flags_and_never_becomes_zero`) were deleted by accident. I noticed it from the test count (20 instead of 24) and restored them verbatim from the session record. They pass.

Not changed:
- the model (hash `dc6e76c9db88e0dd`), features, labels, thresholds and calibration;
- `hydro_check`;
- the app's prediction, warning, ingestion or API code;
- the frontend;
- `moderator-api`;
- production configuration.

The workflow file is unchanged in TASK 07: it is still `workflow_dispatch` only.

## 4. Old and new GFS schemas

**Old: FLAT** (`archive_gfs_forecast_vintages`, TASK 04-06). One record per site, vintage and hour:
`_id = site|fetched_at(µs)|valid_time`, `site_id, fetched_at, valid_time, lead_hours, precipitation_mm, missing, unit, accumulation, before_fetch, kind, source, model_run_time (null), issue_time_basis, grid_location, source_run_id, _batch, _batch_run`.

**New: COMPACT** (`archive_gfs_vintage_docs`). One document per site and retrieval time, or per part of one:
```
_id            gfsvin|site|fetched_at(µs)|first valid hour|number of hours
site_id, fetched_at (retrieval time), vintage_key = site|fetched_at(µs)
valid_times[i], precipitation_mm[i]        hour i: the 1-hour INTERVAL ending at valid_times[i]; None = missing (never 0)
hours, unit "mm", accumulation "1 h, the hour ending at valid_time", accumulation_kind "interval", interval_hours 1
kind "forecast", source, grid_location, source_run_id
init_time null, model_run_time null, init_time_status "unknown: the Open-Meteo GFS API does not report…"
retrieval_time_basis, issue_time_basis, hours_before_fetch
quality_flags  INIT_TIME_UNKNOWN [+ NON_CONTIGUOUS_HOURS] [+ HAS_MISSING_VALUES]
_batch, _batch_run
```

- `lead_hours`, `before_fetch` and `missing` are derived exactly as `gfs.record()` derives them. `expand()` rebuilds the flat records with the **same `_id`**, so the hourly identity is shared by both shapes.
- Cumulative rain is never stored. `cumulative_mm()` derives it, and it becomes unknown from the first missing hour on.
- **NOAA (`gfs_noaa_runs`) is unchanged.** `init_time` comes from the GRIB index of the examined runs only. Nothing generalises it.

## 5. Compact GFS integration evidence

**The real collector writes compact.** Three executed checks:
- `test_archive_backup_restore.py::test_collector_script_takes_uris…` runs the **script**. It produced 1 compact document with 4 hours, and 0 flat rows.
- In the rehearsal, steps 3, 4b, 6a and 12a ran `archive_gfs_vintages.py` against a scratch source. The output shows `"shape": "compact"`: 1,920 hours in 20 documents, a repeat added 0, a third vintage added 960 hours in 10 documents, and the flat stream had 0 rows.
- `test_the_collector_writes_compact_documents_not_flat_rows` checks it on both sinks.

**`test_archive_gfs_compact.py`** (37 tests, file and Mongo sinks):

| Required test | Covered by |
|---|---|
| Initial insertion | `…writes_compact_documents…` |
| Repeat | `test_repeated_collection_adds_nothing` |
| Several vintages of one site | `test_several_vintages_of_one_site_are_all_kept_and_never_overwritten` |
| Vintages 1 ms apart are distinct | `…never_one_vintage_even_a_millisecond_apart` |
| Several sites per vintage | `test_several_sites_in_one_vintage…` |
| Concurrent insertion | 4 threads, 4 separate clients: 4 documents, 384 hours counted exactly once |
| Partial-batch failure | `test_partial_batch_failure_is_visible_and_a_retry_completes_it` |
| Interrupted collection | Process death mid-insert: `recovery_required`, then `recover_batches` reports found 1 / offered 2, then the retry completes |
| Metadata and provenance | `test_metadata_and_provenance_are_kept` |
| Init vs retrieval time | `test_initialisation_time_is_unknown_and_never_replaced_by_retrieval_time` |
| Valid time, lead, before-fetch | Field-for-field identical to the flat records |
| Interval vs cumulative | `cumulative_mm` returns `[1.0, 1.0, 3.5, None, None]` |
| Gaps in hours | `NON_CONTIGUOUS_HOURS` |
| A vintage that arrives in two parts | 96 hours stored once |

## 6. Migration and compatibility evidence

**Readers**
- **Old reader** (`build_series_as_of` on a list): works on `expand(compact)` (tested).
- **New reader** (`load_series_as_of`, `vintage_hours`): reads flat history, compact data and mixed archives. It merges by hourly id and **reports** a value conflict between shapes instead of hiding it (tested).

**Migration** (`migrate_flat_to_compact`) works one retrieval time at a time and is additive. It never deletes or changes flat records, and a repeat writes 0. `reconcile_shapes` compares every flat hour with its compact copy on value, unit, accumulation, lead and before-fetch.

On a **temporary copy of the real local archive**:

| Measure | Result |
|---|---|
| Flat records | 24,576 (28 retrieval times, 64 sites) |
| Before migration | 24,576 missing in compact (the check detects it) |
| Migration | 24,576 hours to 256 documents in 7.6 s (file sink) |
| After migration | matched 24,576, missing 0, value mismatches 0 |
| Second run | 0 written |
| As-of comparison: every site at 7 issue times, flat vs compact | 448 comparisons, 0 differences |
| Flat records afterwards | unchanged (same ids) |

The real local archive itself was **not** migrated: it is left as it was.

**Interrupted migration.** Stopping after 2 of 4 vintages leaves 48 hours missing and 0 wrong values. In that state, readers answer correctly from the flat records, and resuming completes the migration (tested).

**Rollback.** `archive_gfs_vintages.py --shape flat` brings back the TASK 06 writer. Data already in compact form stays readable, and a vintage present in both shapes is read once (tested). No compact data needs deleting to roll back.

**Production migration** is not performed and not authorised. The procedure is in section 19.

## 7. Query optimisation and index evidence

| Path | Before | Now |
|---|---|---|
| FFWC: is this reading or revision already archived? | `existing()`, the whole stream | `known_events`: `_id $in [page ids]` plus `revises $in [page ids]`, two queries per 1,000 ids |
| FFWC: raw page already stored? | `existing("ffwc_raw")`, every page with its HTML | `existing_ids(["sha"])`: one `_id` lookup returning only the id |
| FFWC quality comparison (jumps, new or missing stations) | `read_all`, everything | `observed_at >= now-10 d`, original readings only, projected fields. A window is right here because it is a comparison with recent values, **never de-duplication**. |
| GFS: hours already archived | `existing()` | `vintage_key $in [this run's vintages]`, returning `valid_times` only |
| NOAA | `existing()` plus JSON parsing of everything | `existing_ids` plus `init_time $in` |
| Status report | whole log plus every record | newest 60 log rows (index on `fetched_at`); counts via `count_documents` and `estimated_document_count`; `distinct(table_date)` |

Evidence, all executed in `test_archive_scale.py` (MongoDB 8.2, 204,000 FFWC readings + 51,200 compact GFS documents):
- **No find without a filter** on the record collections during `collect` or GFS archiving (command monitoring).
- **The status report sends no `find` at all** to the records.
- **At most 4 reads** of the records per run, for a 6-reading page and for a 234-reading page alike. There is no N+1.
- `explain()` on the `_id $in`, `revises $in` and recent-window queries shows IXSCAN, no COLLSCAN, and at most 1,200 documents examined.
- `distinct(table_date)` uses DISTINCT_SCAN.
- The GFS `vintage_key` lookup uses IXSCAN and examines 1 document.

The provisioned scratch server in the rehearsal had every index, including `vintage_key_1` and `observed_at_1` (step 1).

## 8. Performance results

Measured with `scripts/archive/measure_query_scaling.py` on a disposable local MongoDB 8.2 (private container, removed afterwards). Each run is a 100-station page; times are the median of 3.

| Archive size | Run time (new path) | Queries to records per run | Documents examined by the id lookup | Python peak memory (new) | Old full read: time | Old full read: memory | Status report |
|---|---|---|---|---|---|---|---|
| 10,700 | 21 ms | 3 | 100 | 0.94 MB | 0.16 s | 18.6 MB | 6 ms |
| 100,700 | 21 ms | 3 | 100 | 0.93 MB | 1.34 s | 91.3 MB | 18 ms |
| 1,000,700 | 21 ms | 3 | 100 | 0.94 MB | 13.7 s | not traced | 84 ms |
| 3,000,700 | 31 ms | 3 | 100 | 0.94 MB | 54.1 s | not traced | 0.45 s |

- **New path:** run time, query count, documents examined and memory stay flat from 10 k to 3 M records.
- **Old path:** grows linearly.
- **Status report:** grows slowly, because `distinct(table_date)` and the recent count are index scans. It stays well under a second at 3 M.
- 3 M readings is about 80 years of FFWC at 100 stations a day.
- In the scale test (204 k records), the new run's traced peak was more than 20 times below the old full read's (asserted).

Limits:
- Synthetic data, one machine, one server, no network latency. Atlas would add round-trip time per query: 3 queries per run.
- Memory was traced for the old path only up to 200 k (tracing a 3 M read takes minutes).

## 9. Historical de-duplication design

- **Guarantee:** the database-enforced `_id`. A second insert of the same id is rejected (E11000) and counted as skipped, whatever its age, the time window or the number of concurrent collectors.
- **Lookups** fetch exactly the ids that this run could write, over the **whole** history. There is no recent-only window, so a backfill of a years-old page is de-duplicated like today's. Tested: `test_old_records_are_still_deduplicated` backfilled a page from about 4.6 years back into the 204 k archive and added 0 records.
- **No identity registry was introduced.** The collection's own `_id` index is the registry, so nothing can drift out of step with the records.
- **File sink** (local only): de-duplication runs under the per-stream lock over all ids, which is complete but linear. Lookups read the batch files.
- **GFS compact:** two collectors that saw different stored states can write overlapping documents. No hour is lost and no value changes; readers merge by hourly id and report a conflict if values differ. Tested with 4 concurrent collectors: 4 documents, each hour counted once.

## 10. FFWC station identity design

1. **Source observation identity:** `_id` = `station_key|water_level|observed|<source time UTC>|ffwc-public-table`. This is unchanged from TASK 06.
2. **Internal station entity:** `station_entity_id`, which today equals `station_key`, a key derived from the published name.
   - The **evidence for this**: the public page publishes no station id. TASK 07 checked the saved page and found no id attribute, data attribute or code token.
   - `official_station_id` stays `null`. No id is ever invented.
3. **Matching status** (`identity_status`), together with `identity_basis`:

| Status | When | Key |
|---|---|---|
| `name_only_unverified` | The name is unique on the page | `ffwc-name:<slug>` (unchanged, so all TASK 04-06 data stays on the same key) |
| `name_collision_unresolved` | Two rows normalise to one slug but differ in exact name, river or basin | `ffwc-name:<slug>#<sha256(exact name\|river\|basin)[:8]>`, stable day to day (tested) |
| `indistinguishable_rows_unresolved` | Rows are identical in name, river and basin | `…#<hash>#row<n>`. The order on the page is the only difference, and the status says so. |

- **Collisions** are a warning (`STATION_NAME_COLLISION`) and no longer an error. The rest of the page is archived. Tested: the collision rows are kept apart, the page status is `ok`, and the other stations get normal keys.
- **Renames:** a new name starts a new series. `identity_report()` lists `rename_candidates` (one key stops, another starts on the same river and basin within 7 days, with up to one shared day) with status `candidate_unverified` and the evidence needed. `verified_links` is always 0.
- Exact names, rivers and basins are kept on every record, so aliases are derivable (`identity_report()["aliases"]`).
- **Evidence needed to verify a relationship:** an FFWC or BWDB station list with ids, or a dated notice of a rename, recorded with its source.
- **Station-master counts unchanged:** `data/archive/station_master` still has 223 candidate links and 0 verified (`summary.json` `verified_links: 0`). The files date from TASK 05; TASK 07 did not write them.

## 11. FFWC missing-day recovery design

- **What the source offers:** the public page shows two 06:00 columns, yesterday and today. The saved page shows no date parameter or archive listing.
  - I made no network request in TASK 07, so other FFWC endpoints were **not** investigated.
  - Probing them, or using the new FFWC site's API, is an external request that needs approval. Tokens embedded in FFWC's JavaScript stay off-limits.
- **`gap_report()`**
  - Covered dates are each archived table date plus the day before it, taken from the indexed `distinct(table_date)`.
  - Each missing day is classed as `recoverable_from_live_page` (yesterday or today in Dhaka) or `unrecoverable_from_live_page`.
- **`record_gaps()`** appends one `ffwc_gaps` record per unrecoverable day: id `gap|<date>`, written once, and never deleted when filled. The reason and recovery text say: *only a saved page or an approved historical source; never estimated*. CLI: `collect_ffwc_daily.py --gaps`.
- **`backfill_snapshot(sink, bytes, retrieved_at, source_url, provenance)`**
  - Archives an operator-supplied saved page through the same path as a live run. The raw page is kept with `mode: "backfill"` and its provenance.
  - Ids are deterministic, so a repeat adds 0. Nothing is overwritten.
  - `fetched_at` is the retrieval time; `observed_at` comes from the page.
  - The page is compared with the archive **as of its retrieval time**, so an older copy cannot create a false change against a later state (tested).
- **`replay_raw_pages()`** (`--replay`) re-reads every stored page in the order it was seen (fetch log plus raw pages) and adds what an interrupted run missed. It is idempotent.
- **What can and cannot be recovered:**
  - A current bulletin is never used to reconstruct a missing bulletin.
  - A day older than yesterday that no stored page holds cannot be recovered without approval.

## 12. FFWC revision-history design

**Identity of an event:**
- The first state is the observation record itself.
- A later state is `<observation id>|rev|t<sha256(previous event id | new text)[:16]>`. So the identity is the **transition**, not the value.

**What follows:**

| Case | Result |
|---|---|
| 100 → 120 → 100 | 3 events. The return to 100 follows a different event, so it has a different id. A→B→A→B→A gives 5 events, each naming the one before. |
| The same page read again by any run, process or concurrent collector | Same ids, stored once (tested with 3 threads) |
| An unchanged reading on a different page (another station changed) | Nothing new for this observation. Both pages are kept as evidence. |

**Fields on each event:** `previous_event_id`, `previous_value_raw`, `first_observed_at` (= `fetched_at`, when Rokkha first saw the state), `snapshot_sha256` (the page that showed it), `source_revision_time: null` and `revision_time_basis`. A revision also keeps `revises` and `REVISED_SOURCE_VALUE`. Suspect zeros and missing values keep their flags.

**What "latest state" means:**
- It is the newest event by first-observed time, then id, **as of** the page's time.
- Live runs use "now". Replay and backfill use the page's own time.

**Interruption:**
- The raw page is stored **before** the readings.
- If a run dies after that, `replay_raw_pages` restores the lost event, including a change that was undone before the next run. Tested: `7.40` → (run killed on `7.90`) → `7.40` was recovered as `7.40, 7.90, 7.40`.

**Compatibility:** TASK 06 revisions (`|rev|<hash of text>`) and TASK 04 revisions (`|rev|<time>`) are read as events, so nothing is duplicated (tested).

**Limits:**
- Changes made and undone between two of our runs are invisible: we keep only what we observed.
- The source never says when it changed a value.
- Two collectors reading *different* pages at the same moment can create a fork: two events with the same predecessor. Both are kept, and "latest" is the newer by first-observed time.
- A replayed page older than an observation's first record cannot insert an earlier original, because the original id is fixed. The page itself remains in `ffwc_raw`.

## 13. Scratch-environment setup

`scripts/archive/rehearse_activation.py` does the whole setup. In order:
1. **Server:** a disposable `mongo:8.2 --auth` container on a random `127.0.0.1` port. The root, writer, reader and backup passwords are generated with `secrets.token_urlsafe` and held in memory. The script checks that no secret appears in any output or in the JSON record.
2. **Accounts:** the real `provision()` creates `archive_writer` (find and insert on the listed `archive_*` collections), `archive_source_reader` (find on `rehearsal_source.rain_forecast_hourly`) and `archive_backup_reader` (find, listCollections, listIndexes on the archive database), plus the collections and indexes.
3. **Collector environment:** each script runs as a separate process with **only** `PATH`, the scratch URI variables and `ARCHIVE_FALLBACK_DIR`. There is no `MONGODB_URI` and no `.env` file is read.
4. **FFWC input:** the public page already saved in `data/archive/ffwc_raw` (real, public), plus a copy with one reading changed, served from a local HTTP server on `127.0.0.1`. No network.
5. **GFS input:** 4 real retrieval times from the local archive, seeded into the scratch source database.
6. **Cleanup:** the container is removed in `finally`. After the run, `docker ps -a` shows 0 rehearsal containers.

## 14. Exact rehearsal commands and results

Run: `python scripts/archive/rehearse_activation.py --out <scratch>/rehearsal.json` gave **28/28 steps PASS**. The commands it ran, with URIs passed only as environment-variable names:

| Step | Command / action | Result |
|---|---|---|
| 1 | `provision(...)` (administrator) | Users `archive_writer`, `archive_source_reader`, `archive_backup_reader`. Indexes include `vintage_key_1`, `observed_at_1` and `revises_1`. |
| 2 | `python scripts/archive/collect_ffwc_daily.py --sink-uri-env ARCHIVE_MONGODB_URI --sink-database rehearsal_archive --source-url http://127.0.0.1:<p>/a` | ok, new 232 |
| 3 | `python scripts/archive/archive_gfs_vintages.py --source-uri-env ARCHIVE_SOURCE_MONGODB_URI --source-database rehearsal_source --sink-uri-env ARCHIVE_MONGODB_URI --sink-database rehearsal_archive` | ok, compact, 1,920 hours in 20 documents, 2 vintages |
| 4 | The same two commands repeated | FFWC new 0 / revisions 0; GFS new 0, already 1,920; no duplicate id |
| 5 | FFWC on page `/b` (changed), then `/a` again | 1 revision, then 1 revision. Bahadurabad history `12.65 → 13.02 → 12.65` (3 events) |
| 6 | Third vintage seeded, GFS run | 960 hours in 10 documents. 3 retrieval times kept, 0 flat rows. |
| 7 | FFWC `--source-url …/down` (HTTP 503) | exit 1, status `failed`, error `HTTP 503` |
| 8 | GFS with a wrong source password | exit 1 |
| 9 | Newest FFWC log row in the archive | `failed`, `HTTP 503`, logged |
| 10 | GFS `--source-uri-env NOT_SET` | exit 1, "is not set" |
| 11 | Fourth vintage; a child process runs the real script and is **killed (`os._exit(9)`) after 5 of 10 documents** | exit 9; state `recovery_required` |
| 12 | `recover_batches(...)`, then the GFS script again | recovered: found 5 / offered 10 (not marked complete). Re-run added 480 hours in 5 documents. `verify_manifests` found 0 problems. |
| 13 | `collect_ffwc_daily.py … --status` | attempts 5, successes 4, consecutive failures 1, archived 234, last 7 days 234 |
| 14 | `load_series_as_of` vs `build_series_as_of` on the source data; `backfill_snapshot` of a saved page with dates shifted 2 days (synthetic, labelled) | 92 hours, identical. Backfill new 232; repeat 0 / 0. |
| 15 | `ARCHIVE_BACKUP_URI=<backup reader> python scripts/archive/backup_archive.py --database rehearsal_archive --out <new folder>` | exit 0, as the **read-only** backup account |
| 16 | `ARCHIVE_RESTORE_URI=<admin> python scripts/archive/restore_archive.py --backup <folder> --database rehearsal_restore` | 545 records, 27 collections, problems `[]`. Every collection count equal. |
| 17 | As writer: update, delete, drop, createIndex, other collection, write to the source; reader insert; backup-account insert | all **denied (13)** |
| 18 | Workflow triggers and local crontab | `["workflow_dispatch"]`; crontab has no archive entry |
| 19 | Hosts in every command and environment | only `127.0.0.1`; no `MONGODB_URI` in any child environment |
| 20 | `docker rm -f` | removed |

**Defects found by the rehearsal**
- **R1, fixed:** restore did not create empty collections. An administrator-provisioned archive has many empty collections, so verification reported `collection_missing` for 12 of them, even though every data count matched. `restore()` now creates every collection in the manifest, with regression test `test_empty_provisioned_collections_are_restored_too`. The rehearsal then passed.
- **R2, design gap, resolved:** a backup needs `listCollections` and `listIndexes`, which the insert-only writer correctly lacks. I added the read-only `archive_backup_reader_role` and tested it in step 15; it is also denied insert in step 17.
- **R3, rehearsal harness only:** a second rehearsal reused its work folder, and the backup tool **correctly refused** to write over the earlier backup. The harness now always uses a new folder. A restore from that run had used the older backup, so it was **not** counted as evidence; the passing run uses a new folder.

**Not verified:** Atlas. Custom roles on Atlas are created through the Atlas UI or API, and no isolated Atlas environment or approval exists, so Atlas role behaviour remains **NOT VERIFIED**.

## 15. Backup and restore results

- The TASK 06 backup and restore suite still passes on the final code, plus the new regression test (22 tests, section 16).
- Rehearsal:
  - backup taken with the read-only account;
  - restore into a separate empty database;
  - 545 records in 27 collections, including the empty ones;
  - verification checked counts, ids, every document, indexes, manifests and revision links: **0 problems**.
- The new transition revisions keep their `revises` link, so `revision_links` verification covers them.
- `ffwc_gaps` is included in the backup streams.

## 16. Final test results (final code state, sequential, private disposable MongoDB)

| Step | Command (from `Backend/`) | Result |
|---|---|---|
| 1 GFS compact storage and migration | `pytest tests/test_archive_gfs_compact.py -q` | 37 passed |
| 2 GFS vintage and provenance (TASK 04-06 GFS tests) | `pytest tests/test_archive.py -k gfs -q` | 5 passed (15 deselected by `-k`) |
| 3+4 Query optimisation, historical de-duplication, performance | `pytest tests/test_archive_scale.py -q` | 8 passed |
| 5 FFWC identity | `pytest tests/test_archive_identity.py -q` | 24 passed |
| 6+7 Missing days, backfill, revision history | `pytest tests/test_archive_ffwc_history.py -q` | 35 passed |
| 8 Failure handling, partial batches | `pytest tests/test_archive_failures.py tests/test_archive_recovery.py -q` | 43 passed |
| 9 Concurrency | `pytest tests/test_archive_concurrency.py -q` | 11 passed (warnings: `fork()` in a multi-threaded process, from the multiprocess test) |
| 10 Scratch activation rehearsal | `python scripts/archive/rehearse_activation.py --out …` | 28/28 steps PASS |
| 11 Backup and restore | `pytest tests/test_archive_backup_restore.py -q` | 22 passed |
| Permissions | `pytest tests/test_archive_permissions.py -q` | 8 passed |
| 12 Full archive suite | `pytest tests/test_archive*.py -q` | **239 passed**, 0 failed, 0 skipped, 0 xfailed |
| 13 Full backend | `pytest -q --deselect tests/test_api_satellite_observations.py::test_rows_are_valid_shares_in_date_order` | **905 passed, 1 deselected, 0 failed** (4 min 14 s) |
| Frontend | not run | no frontend file was changed |

- The deselected test is the known date-dependent one, deselected in every run since TASK 01.
- Before the final sequence, the archive suite went from 158 (baseline) to 239: 80 new tests (37 + 35 + 8) and 1 regression test. Every intentional change to an earlier test is listed in section 3; no test was weakened.

## 17. Consolidated adversarial challenge review

Done after implementation and testing. **PASS** needs executed evidence.

### GFS

| Challenge | Verdict | Evidence / limitation |
|---|---|---|
| Can two forecast vintages collide? | **PASS** | Retrieval time to the µs is in every id and in `vintage_key`; vintages 1 ms apart stay distinct (tested). |
| Can an older vintage be overwritten? | **PASS** | No update path; DB `_id`; 4 vintages of one site keep their own values (tested); the writer is denied update (rehearsal 17). |
| Can initialisation and retrieval times be confused? | **PASS** | `init_time: null` with an explicit status, the `INIT_TIME_UNKNOWN` flag, and `retrieval_time_basis` (tested). NOAA init times untouched. |
| Can interval and cumulative windows be confused? | **PASS** | `accumulation_kind: interval`, `interval_hours: 1`; cumulative is derived only and unknown after a missing hour (tested). |
| Can migration lose values or metadata? | **PASS** | Real data: 24,576 / 24,576 matched, 0 mismatches; 448 as-of comparisons identical. |
| Can an interrupted migration leave inconsistent representations? | **PASS** | Flat stays complete; partial compact never holds a wrong value; readers merge; resume completes (tested). |
| Can rollback be performed safely? | **PASS** | `--shape flat`; mixed archives read once; nothing deleted (tested). |

### Query scalability

| Challenge | Verdict | Evidence / limitation |
|---|---|---|
| Full-collection scans still present? | **PARTIAL** | None in any collector path or `status_report` (command monitoring). Still full by design: `existing()` and `read_all()` (kept for tools and tests), backup and verification, `replay_raw_pages` (reads the log and the raw ids, a recovery tool), and the file sink (local only, linear). |
| Indexes actually used? | **PASS** | `explain`: IXSCAN and DISTINCT_SCAN, bounded documents examined (tested on 204 k records). |
| Can historical duplicates still enter? | **PASS** | DB `_id`; full-history id lookups; a years-old backfill added 0 (tested). |
| Can backfills bypass de-duplication? | **PASS** | Same path as live; repeat adds 0 (tested on both sinks and in the rehearsal). |
| N+1 queries? | **PARTIAL** | None per run: at most 4 reads for 6 or 234 readings (tested). `identity_report` (an operator report) sends 3 indexed queries per station key, about 300 for 100 stations: bounded by the station count, not the record count. |
| Does status reporting load unnecessary documents? | **PASS** | No `find` on the records (tested); 0.45 s at 3 M. |
| Can the identity registry become inconsistent? | **PASS** | No separate registry: uniqueness is the collection's own `_id` index. |

### FFWC

| Challenge | Verdict | Evidence / limitation |
|---|---|---|
| Can renames create misleading new identities? | **PARTIAL** | A rename is a new series by necessity (the source has no ids). It is marked unverified and flagged as a candidate, never merged. It cannot be resolved without authoritative evidence. |
| Can two distinct stations be merged? | **PASS** | No merging code path; collision rows get separate keys (tested); exact names kept. |
| Can name collisions break collection? | **PASS** | Now a warning; the page is archived (tested). |
| Can missing days be detected? | **PASS** | `gap_report` and `record_gaps` (tested). |
| Are unrecoverable gaps clearly reported? | **PASS** | Recorded once with reason and recovery text; never estimated (tested). |
| Can revisions be lost? | **PARTIAL** | Not among observed pages: replay recovers interrupted runs (tested). Changes made and undone between two runs are never observed. |
| Can a reverted reading be preserved? | **PASS** | 3 events (tests and rehearsal step 5: `12.65 → 13.02 → 12.65`). |
| Can repeated retrieval create duplicates? | **PASS** | Deterministic transition ids; repeats add 0 (tested, including 3 concurrent collectors). |
| Can an interrupted batch lose revision information? | **PASS** | The raw page is stored first; replay restored a change that was later undone (tested). |

### Operational safety

| Challenge | Verdict | Evidence / limitation |
|---|---|---|
| Can partial batches be marked complete? | **PASS** | Killed child process gave `recovery_required`, then `recovered` with found 5 / offered 10 (rehearsal 11-12; tests). |
| Can concurrent collection introduce duplicates? | **PASS** (MongoDB) | FFWC same revision: 3 threads; GFS: 4 threads; TASK 06 suite. A file sink shared across machines is **not verified**. |
| Can backup omit manifests or revisions? | **PASS** | Every `archive_*` collection, including empty ones after R1; revision links verified. |
| Can restore appear successful while data is missing? | **PASS** | The restore script always verifies; R1 was **caught by that verification**. |
| Can the scratch workflow access production configuration? | **PASS** | Child environment holds only `PATH` and scratch variables; hosts only `127.0.0.1` (rehearsal 19). |
| Is scheduling still disabled? | **PASS** | `workflow_dispatch` only (YAML parsed); no local cron. External services (cron-job.org, GitHub settings) were not touched. |
| Are restricted permissions enforced? | **PASS** on MongoDB 8.2 / **NOT VERIFIED** on Atlas | 8 denials (rehearsal 17); TASK 06 permission suite passes. |

Defects found by this review or the rehearsal and fixed in TASK 07, each with a regression test:
- R1: empty collections not restored.
- R2: backup needed a privilege the writer lacks; the read-only backup role was added.
- The two accidentally deleted tests were restored.

## 18. Remaining limitations

- **FFWC identity:**
  - no official ids;
  - renames split series until evidence links them;
  - identical-looking rows are separated only by page order.
- **Revisions:** changes between our runs are invisible; the source gives no revision time; concurrent collectors reading different pages can fork the chain (both events kept).
- **Missing days:** only yesterday and today are recoverable from the live page. Older days need saved pages or an approved historical source. Other FFWC endpoints were **not investigated** (no external requests).
- **File sink:** lookups are linear. It is the local and development sink; the production design is the MongoDB sink. A file sink shared across machines is not tested.
- **GFS:**
  - Open-Meteo init time is unknown.
  - NOAA init time is evidenced only for the examined runs.
  - Two concurrent collectors that saw different stored states may write overlapping compact documents. No loss, and conflicts are reported, but storage is duplicated.
- **Full-history tools by design:** backup, verification and `replay_raw_pages` read all of the archive.
- **Not verified:**
  - Atlas: roles, storage accounting, latency;
  - performance on real network latency;
  - `mongodump`.
- **Not done here:** the local real archive was not migrated (only a temporary copy was).

## 19. Production activation blockers (each needs explicit approval)

1. **Accept the TASK 07 changes:** review and merge into `production`. Not done; not authorised.
2. **Archive database:** choose it (recommended: a separate `rokkha_archive`).
3. **Accounts:** an administrator creates `archive_writer_role`, `archive_source_reader_role` and `archive_backup_reader_role`, with their users, in the Atlas UI or API with the privileges in section 13, then the collections and indexes. On Atlas this is **not verified**.
4. **Secrets:** add `ARCHIVE_MONGODB_URI` and `ARCHIVE_SOURCE_MONGODB_URI` as repository secrets, plus a backup credential stored outside GitHub.
5. **Historical GFS data, if any reaches production:**
   - Production holds no archive yet, so **no production migration is needed** if the archive starts in compact form.
   - If flat data is ever loaded, the procedure is: `migrate_flat_to_compact`, then `reconcile_shapes` (it must say `ok`), then keep the flat collection. Deleting it is a separate decision.
6. **Backup:** choose the location and schedule, and do one restore test into an empty scratch database on the real cluster.
7. **Groq key:** rotate it (TASK 06 finding; not attempted here).
8. **First runs:** a first manual workflow run with `confirm_remote_write`, then `--status` and `--gaps` checks.
9. **Timer:** set up the cron-job.org job (05:00 UTC) and token. Not created.
10. **External FFWC sources:** a decision on approaching FFWC or BWDB for a station list with ids and for historical tables (external requests; not sent).

## 20. Recommended next task

**TASK 08: Atlas staging rehearsal and owner sign-off pack.**
- With the owner's approval, create a **separate non-production Atlas project or cluster** (free tier).
- Run `rehearse_activation.py` steps 1-17 against it with the three restricted roles created through the Atlas UI or API. That turns "NOT VERIFIED on Atlas" into evidence for roles, latency and storage accounting.
- Prepare the one-page activation checklist for the owner (blockers 1-9), with exact clicks and commands.

Do not activate production in that task either.
