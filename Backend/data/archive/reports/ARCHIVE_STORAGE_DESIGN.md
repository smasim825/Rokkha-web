# Archive storage design (insert-only Atlas collections)

Status: **design and tested on a throw-away local database. Nothing exists in Atlas.** Code: `sinks.py` (`MongoSink`).

## Collections (all new, prefix `archive_`; none of the existing collections is read for writing or changed)

| Collection | Content | `_id` (the de-duplication key) | Read indexes (non-unique) |
|---|---|---|---|
| `archive_ffwc_observations` | one reading per station and source time | `ffwc-name:<slug>|<observed_at>` (station + **source** time) | `(station_key, observed_at)`, `(table_date)` |
| `archive_ffwc_observations` (revisions) | same collection, `_id` ends `|rev|<fetch time>`, fields `revises`, `previous_value_raw` | -- | -- |
| `archive_ffwc_raw` | the page, base64, once per sha | page sha256 | `(fetched_at)` |
| `archive_gfs_forecast_vintages` | Open-Meteo GFS hour for a site and a fetch | `site|fetched_at|valid_time` | `(site_id, fetched_at)`, `(fetched_at)` |
| `archive_gfs_noaa_runs` | NOAA run provenance (no grids) | `gfs-run|<init>|<sha16>` | `(init_time)`, `(available_at)` |
| `archive_<stream>_batches` | one manifest row per `append` call | `<batch>|<write time>` | `(written_at)` |
| `archive_<stream>_log` / `archive_ffwc_fetch_log`, `archive_gfs_archive_log` | one row per run (status, counts, quality findings, error) | `<fetched_at>|<status>` | -- |

The `_id` is already unique in MongoDB, so **no extra unique index is needed**: a repeated record is rejected by the server (`E11000`), the sink counts it as
"already archived". Records written by `MongoSink` are stamped with `_batch` (the batch name), so provenance survives even if the manifest row is lost.

## Schemas (fields that matter)

- FFWC observation: `_id, station_key, station_name, river, basin, value (null if missing/suspect), value_raw, unit "mMSL", kind "observed", quality_flags[], observed_at (source), fetched_at (collection), table_date, danger_level_mmsl, snapshot_sha256, source_url, record_class "physical_gauge", official_station_id null, _batch`.
- GFS vintage: `_id, site_id, fetched_at, valid_time, lead_hours, before_fetch, precipitation_mm, missing, unit, kind "forecast", model_run_time null, issue_time_basis, grid_location, _batch`.
- NOAA run: see `gfs_noaa.run_record` (init_time, available_at, retrieval times, file sha256/size, source objects, message list with windows and units, quality_flags).

## Revision handling

A reading is identified by station and source time. If the page later shows different text for the same key, a new `|rev|` record is inserted and the original stays.

**Defect found (demonstrated, not fixed):** a later run compares the page with the *original* record only. If the source keeps showing the revised text, **every run inserts another identical revision record** (three runs gave 5 records for one reading: 2 originals + 3 copies of the revision, checked on the file sink; the Mongo sink shares the code).
FFWC shows a reading for about two days, so with the planned one run a day the copies are few, but retries and manual runs add more. Nothing is lost or overwritten; the cost is duplicate history.
`tests/test_archive_recovery.py::test_same_revision_seen_again_is_not_stored_again` is marked `xfail(strict)` and documents it. The fix is small (compare with the newest stored text for that key) but changes collection behaviour, so it **waits for approval**.

## Batch-level provenance

`archive_<stream>_batches`: `{batch, offered, inserted, skipped_existing, first_id, last_id, written_at}`. `inserted < offered` means a repeat or a recovered partial write. `_batch` on each record ties it back.

## Write permissions

Create a dedicated Atlas database user for the archive with `insert` and `find` (plus `createIndex`) on the `archive_*` collections of one database, and **no** `update`, `remove`, `dropCollection`.
The runner uses that user (secret `ARCHIVE_MONGODB_URI`), not the application's. The current workflow uses `MONGODB_URI` (the app's credential, which can write everywhere); this is the main reason to create the dedicated user **before** activation. Reads of `rain_forecast_hourly` need a second, read-only credential or the same app user read-only; the script only calls `find`.

## Expected size

Measured on the real local archive (2026-12-12 to 2026-12-15). NDJSON bytes; BSON is similar before indexes.

| Stream | Measured | Per day | Per year | Note |
|---|---|---|---|---|
| FFWC observations | 232 records = 184 KB (790 B each) | 116 new readings = about 92 KB | about 34 MB | the second column of one day equals the first of the next, so only about 116 are new per day |
| FFWC raw page | 88 KB (66 KB page, base64) | 88 KB | about 32 MB | gzip before base64 would cut it to about 10 MB |
| **GFS Open-Meteo vintages** | 24,576 records = **15.4 MB in about 3.9 days** (7 fetches a day, 878 records each) | about 3.9 MB | **about 1.4 GB** | **above Atlas free tier (512 MB)**. A cluster of that size cannot hold it for a year with the current record shape. |
| GFS NOAA run index | 14 runs = 0.8 MB (57 KB each) | 2-4 runs: 0.1-0.2 MB | about 40-80 MB | messages list dominates; could be slimmed |
| NOAA GRIB files (if ever downloaded) | 60 MB per run | 120 MB (2 runs) | about 44 GB | **never in MongoDB**; needs object storage |
| Batch manifests and logs | small | < 50 KB | < 20 MB | |

**Decision needed before activation:** either (a) archive Open-Meteo GFS as one document per site and vintage with arrays of hours (about 1,800 documents per 4 days, about 0.9 MB, so about 85 MB a year), (b) keep only one or two vintages a day (about 6x less), or (c) buy storage. Option (a) is recommended. It changes the record shape, so it is a design change, not made.
The earlier README figure of "about 1.5 MB a day in all" was **wrong** (it was 4.5x too low); corrected in the README.

## Backup and restore

- Atlas: free/shared tiers have no continuous backup. Enable a scheduled snapshot on the cluster (M10+) or run `mongodump --db <db> --collection archive_...` weekly to a bucket the app does not write to.
- File sink / dump format: NDJSON batches are plain files; copy the folder (`rsync` or a git-annex-style off-site copy).
- Restore: `mongorestore` the `archive_*` collections into an empty database, or replay NDJSON batches through `MongoSink.append` (idempotent: duplicates are skipped). Raw pages in `archive_ffwc_raw` allow re-parsing.
- Test the restore once before relying on it (`mongorestore` to a scratch database and compare counts).

## Retention

Keep everything by default: this is the historical record. Exceptions that need a decision: (1) Open-Meteo vintages, after compaction, keep all; (2) FFWC raw pages: keep (small); (3) logs: keep 2 years.
Nothing is ever deleted by code; a retention change is a manual, approved action with a backup first.

## Partial writes and repeated runs

`insert_many(ordered=False)` is not a transaction. A crash leaves some records written. The next run recomputes what is missing from `_id`s and inserts only that. Tested for both sinks
(`tests/test_archive_recovery.py`). A repeated run inserts nothing and writes a log row and a batch row only when it inserted something.
Two runs at the same moment (cron-job.org plus a manual run): both read `existing`, both try to insert; the server rejects duplicates, the sink counts them as skipped. The workflow also has a `concurrency` group.

## Limits and risks

- `existing()` loads every `_id` of a stream. At 1.4 GB/year of GFS this will not scale; with option (a) it is about 1,800 per 4 days. Even then it should be restricted to a time window before the first year ends.
- No transaction ties raw page, observations and log together; the order (raw, then observations, then log) means a crash never loses a source page.
- The runner's Atlas IP allow-list must include GitHub runners (the daily update already needs it).

## TASK 06 update (2026-12-15)

This section is appended; the text above is TASK 05's and is unchanged.

- **FFWC revision defect: fixed.** Revision ids are now deterministic, so a repeated revision is stored once. The two expected-failure tests now pass.
- **Manifests:** the single "after insert" manifest row is replaced by append-only `started`, `completed`, `failed` and `recovered` events.
- **Correction to the GFS description above:** the local archive is 64 sites × 4 vintages a day × 96 h, which is 256 site-vintages in 4 days. The 28 distinct `fetched_at` values are 7 site groups a day, not 7 vintages a day. The ~4.1 MB/day estimate still holds: measured 4.19 MB/day of data plus indexes.
- **Compact shape:** one document per site and vintage, about 0.21 MB/day, lossless. It is implemented and tested, but not yet wired into the collector.

See TASK_06 report section 7.
