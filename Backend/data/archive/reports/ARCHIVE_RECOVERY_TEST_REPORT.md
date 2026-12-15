# Archive recovery test report

All tests use isolated data: pytest temp folders, and a throw-away database `archive_recovery_<random>` on the local test server (127.0.0.1:27018),
dropped after each test. After the runs no `archive_*` database remained, and `hydro_check` counts were unchanged (reaches 70,712; basins 716; stations 9; ...). Atlas was never contacted.
Fixtures are hand-made FFWC-shaped HTML and synthetic GFS records, not real data.

## Results (2026-12-15)

| Run | Result |
|---|---|
| `tests/test_archive.py` + `test_archive_recovery.py` + `test_archive_foundation.py` | **63 passed, 2 xfailed** (the xfails are the demonstrated revision-duplicate defect, on the file and the Mongo sink) |
| Full backend suite (before the xfail test replaced a weak assertion) | **729 passed, 1 deselected**, 0 failed. The deselected test is the known date-dependent `test_api_satellite_observations.py::test_rows_are_valid_shares_in_date_order`. |
| An earlier full run | 725 passed, **4 failed** in `test_ops_snapshot.py`. They pass alone (18/18) and in the clean full run: they failed because I started a second pytest session against the same test database while the full run was going. Not a code problem, but it shows the suite cannot be run twice at once. |
| Frontend | not run (no frontend file touched in this task) |

## Scenarios (each runs on the file sink and on the Mongo sink)

| Scenario | Test | Result |
|---|---|---|
| Successful collection; repeat | `test_success_then_repeat_is_idempotent` | 6 records, repeat adds 0, no duplicate ids |
| Network failure | `test_failures_never_touch_existing_records[boom]` | status `failed`, logged, records unchanged, next good run ok |
| HTTP 503, empty body, no table, missing unit, binary garbage | same, 5 variants | `failed` or `unparsed`, logged, records unchanged |
| Partial batch failure (connection dropped after 2 of 6 records) | `test_partial_batch_failure_recovers_without_duplicates` | collector logs `unparsed` with the error and does not raise; rerun inserts the 4 missing only; 6 unique records; log reads `[unparsed, ok]` |
| Disk error before the file rename (file sink) | `test_file_sink_crash_before_rename_leaves_no_partial_batch` | no partial batch is visible; rerun succeeds; no duplicates |
| Revised FFWC reading | `test_revised_reading_is_kept_beside_the_original` | original texts kept, revision added as a separate record |
| GFS archive partial write | `test_gfs_archive_recovers_after_partial_write` | rerun completes to 12 unique records |
| Repeated revision | `test_same_revision_seen_again_is_not_stored_again` | **XFAIL: defect** (below) |
| Mongo batch provenance, indexes | `test_mongo_batch_provenance_and_indexes` | `_batch` on records, one manifest row, indexes idempotent |
| No update/delete path in `MongoSink` | `test_mongo_sink_has_no_update_or_delete_path` | passes (source inspection) |
| Only `archive_*` collections are created | `test_mongo_sink_only_creates_archive_collections` | passes |
| Naive timestamps from the database | `test_mongo_times_come_back_timezone_aware` | passes |
| Atlas / `hydro_check` refusal | `test_mongo_sink_refuses_atlas_and_protected_database` | passes |

## Defects found while testing

| # | Defect | Status |
|---|---|---|
| 1 | A storage error while saving the raw page escaped `ffwc.collect` (it must never raise and must log) | **fixed** (own new code, not an existing collection) |
| 2 | A GFS vintage that arrives in two parts produced a batch name collision on the file sink, blocking archiving for good | **fixed** (batch name carries a digest of its records) |
| 3 | `-` (the source's "no reading" mark) was reported as `VALUE_UNPARSEABLE` (fixed in TASK 04 already; test added) | fixed |
| 4 | Repeated identical revisions are re-inserted each run | **demonstrated, NOT fixed, needs approval** |
| 5 | `MongoSink` had no batch provenance or read indexes | added (insert-only, additive) |
| 6 | `ffwc.collect` can still raise if the **log write itself** fails (e.g. disk full on `sink.log`) | open, not fixed (the sink log call is unguarded); the runner script would exit non-zero with a traceback |

## Not tested

A real Atlas run, real network failure modes beyond a raised exception, concurrent runs from two machines, restore from a `mongodump`, runner memory with a year of data (`existing()` loads all ids).

## TASK 06 update (2026-12-15)

**The two expected failures recorded above now pass.** New evidence:
- failure handling: 18 tests;
- concurrency and partial batches: 11;
- backup and restore: 21;
- permissions: 8;
- identity: 24.

Archive suite: 158 passed. Full backend: 824 passed. See TASK_06 report sections 5, 6, 9 and 10.
