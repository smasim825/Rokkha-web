# Historical hydrological archive

Append-only record of what the sources said, and when. Nothing here changes the flood model, alerts, SOS or the
rescue workflow. Archive contents (`ffwc_*/`, `gfs_*/`) are git-ignored; only code and these notes are tracked.

## What is archived

| Stream | Source | Key | Notes |
|---|---|---|---|
| `ffwc_observations` | FFWC public observed water-level table (`old.ffwc.gov.bd/ffwc_charts/waterlevelobs.php`) | station name + source time | Physical gauges, mMSL, readings at 06:00 (two per page). One record per station and column, with raw text, cleaned value, danger level, flags, `observed_at` (source time) and `fetched_at` (collection time). |
| `ffwc_raw` | the same page | sha256 | The page byte for byte (base64), once per distinct content. Lets any parser bug be fixed later. |
| `ffwc_fetch` | log | | Every attempt: ok / failed / unparsed, HTTP status, quality findings. |
| `gfs_forecast_vintages` | GFS via Open-Meteo, copied from `rain_forecast_hourly` (read only) | site + fetched_at + valid_time | One vintage per fetch. Never replaced. |
| `gfs_archive` | log | | Each archiving run. |

Physical gauge observations (`record_class: physical_gauge`, `kind: observed`) are never mixed with GloFAS modelled
discharge cells. ERA5 is never used in place of a forecast.

## Rules the code enforces (tests: `tests/test_archive.py`, 20 tests)

- Append-only. A batch is written to a temp file, fsynced, renamed; an existing batch name is an error.
- Same reading seen again with the same text: skipped. Different text: stored as a separate `..|rev|<time>` record
  with `revises` and `previous_value_raw`. Nothing is overwritten.
- Missing (`-`, empty) and suspect readings keep `value: null` with a flag. `0.00` is flagged `SUSPECT_ZERO`
  (FFWC prints 0.00 for "no reading" too), never stored as a level of zero.
- A failure (network, HTTP error, empty or unparseable page, missing unit) writes a log line and leaves every earlier
  file untouched. Scripts exit 1 so a scheduler shows the failure.
- Quality findings stored with each fetch: unit missing, date in the future, stale table, unexpected column dates,
  invalid or duplicate station names, new or missing stations, mostly-zero tables, implausible or unparseable values,
  implausible danger levels, jumps over 3 m between snapshots.
- GFS: `model_run_time` is null because the API does not report it. The vintage is identified by `fetched_at`
  and `lead_hours = valid_time - fetched_at` (a conservative lead). Hours at or before the fetch time are kept but
  flagged `before_fetch`; `gfs.forecast_records()` and `gfs.build_series_as_of()` exclude them, and the latter never
  uses a vintage fetched after the issue time.

## Run by hand

```bash
cd Backend
python scripts/archive/collect_ffwc_daily.py            # FFWC into data/archive/ (no login, one public page)
python scripts/archive/collect_ffwc_daily.py --status   # availability, freshness, missing table dates
python scripts/archive/archive_gfs_vintages.py --env /path/to/.env   # reads rain_forecast_hourly with find() only
python scripts/archive/run_daily_archive.py --env /path/to/.env      # both, independent
```

## Activating scheduled collection (NOT done; needs the owner's approval)

Full checklist with every approval point: `reports/SCHEDULER_ACTIVATION_GUIDE.md`. Design: `reports/ARCHIVE_SCHEDULING_DESIGN.md`, `reports/ARCHIVE_STORAGE_DESIGN.md`. The timing below was changed to 05:00 UTC.

The existing daily update prunes `rain_forecast_hourly` to 3 days, so GFS vintages not copied within about 3 days are
gone for good. FFWC's public page shows only the latest day, so a missed day is not recoverable from it.

A GitHub runner is thrown away after every run, so a file archive there would be lost. Choose one sink:

**A. MongoDB, insert-only (what `.github/workflows/archive-hydro.yml` does).**
1. Decide the target. Recommended: the same Atlas database, new collections `archive_*` (insert-only; existing
   collections are not touched). Alternative: a separate database or cluster, then use a new secret.
2. Confirm Atlas has room. **Corrected:** GFS vintages are about 3.9 MB a day (about 1.4 GB a year) and FFWC about 0.18 MB a day. The GFS shape must be reduced first; see `reports/ARCHIVE_STORAGE_DESIGN.md`.
3. Merge `.github/workflows/archive-hydro.yml` to the default branch (`production`). It has only a manual trigger.
4. Test once: Actions > Archive hydrological source data > Run workflow, tick `confirm_remote_write`.
   Check collections `archive_ffwc_observations` and `archive_gfs_forecast_vintages`; run it again: 0 new records.
5. Schedule it, preferably like the daily update: a second cron-job.org job (05:00 UTC = 11:00 Dhaka) that POSTs
   `workflow_dispatch` for `archive-hydro.yml` on `production` with inputs `{"confirm_remote_write": "true"}`,
   using the existing GitHub token. Or uncomment the `schedule:` block in the workflow (GitHub's timer has run hours late).
6. Watch it: a failed run shows red in Actions. Run `collect_ffwc_daily.py --sink-uri ... --status` for freshness.

**B. A machine that stays on.** Run `run_daily_archive.py` daily from cron there; files go to `data/archive/`. Back up
that folder. No database approval needed, but the machine must be on at least every 2 days.

To switch off: delete the cron-job.org job (or comment the `schedule:` block). Archived records stay.

## Limits of the sources (read before using the data)

- FFWC page: only the latest day (two columns); no station IDs, no coordinates; 0.00 is ambiguous; time zone is not
  stated (06:00 assumed Bangladesh time); the site has a history of outages. Today's archive starts on 2026-12-15.
  There is no history before that unless FFWC/BWDB supply it (see `data_requests/`).
- GFS: only the vintages that existed in `rain_forecast_hourly` on 2026-12-15 (28 fetches, 2026-12-12 to 2026-12-15).
  Run initialisation time is unknown. No older vintages are recoverable from our own data.
- Candidate backfill, NOT used and NOT verified: Open-Meteo Previous Runs API (`previous-runs-api.open-meteo.com`,
  `precipitation_previous_dayN`, `models=gfs_global`) returns per-lead values for past days. Its exact semantics
  (run time, hour alignment, how a lead is defined) must be checked before storing anything from it as a vintage.
  The Open-Meteo historical-forecast API stitches the best forecast per hour: not suitable, it is not a vintage.
- Observed water levels exist only from FFWC; GloFAS discharge in the database is modelled, not observed.

## Recovery

Every archive file is plain NDJSON. Raw FFWC pages are kept in `ffwc_raw`, so records can be rebuilt by re-parsing.
If a batch file is damaged, delete only that batch file and re-run: records re-appear only if the source still holds
them. Never edit a batch by hand.

## TASK 06 update (2026-12-15)

Full details: `reports/TASK_06_ARCHIVE_REMEDIATION_REPORT.md`.

- **Run statuses:**
  - `ok` is the only success.
  - `degraded` means the data is stored but a manifest or log write failed.
  - `storage_failed`, `failed` and `unparsed` are failures.
  - Scripts exit 1 for anything but `ok`.
- **Fallback for log failures:** log failures go to `_fallback/failures.ndjson`. If that cannot be written, they go to stderr with the `ARCHIVE-FALLBACK` prefix.
- **Batch states:** batches write `started`, then the records, then `completed` (or `failed` if the write raised). Events live in `<stream>/manifest.ndjson` or `archive_<stream>_batches`.
  - A `started` with no end becomes `recovery_required` after 30 minutes.
  - `sinks.recover_batches(sink, stream)` marks those runs `recovered`, without ever marking them complete. Re-running the collector fills the gap.
- **FFWC revisions:** a revision id is `<observation id>|rev|<sha256 of source text>`, so the same revision is stored only once.
- **Database access:** URIs come only from environment variables: `--sink-uri-env NAME`, `--source-uri-env NAME`, `ARCHIVE_BACKUP_URI`, `ARCHIVE_RESTORE_URI`.
  - Indexes are an administrator step: `--ensure-indexes`, or `scripts/archive/provision_archive_access.py`.
- **Backup and restore:**
  - `scripts/archive/backup_archive.py --database D --out DIR`
  - `scripts/archive/restore_archive.py --backup DIR --database EMPTY_DB`

  The restore refuses non-empty targets and always verifies.
- **Storage measurement:** `scripts/archive/measure_storage_shapes.py` (disposable DB only).
- **Archive tests:** they start their own disposable MongoDB container (`tests/archive_mongo.py`) and never use the shared test server.

## TASK 07 update (2026-12-15)

Full details: `reports/TASK_07_ARCHIVE_SCALABILITY_AND_ACTIVATION_REHEARSAL.md`.

- **GFS shape:**
  - The collector writes **one document per site and vintage** (`archive_gfs_vintage_docs`).
  - `archive_gfs_vintages.py --shape flat` is the rollback.
  - Old flat records stay readable. `gfs.load_series_as_of(sink, site, t)` reads both shapes.
  - Migration: `gfs.migrate_flat_to_compact` (additive, resumable), then `gfs.reconcile_shapes`.
- **Bounded queries:** no collector loads a whole collection any more.
  - De-duplication covers the whole history. It uses `_id` lookups of this run's ids, plus the database's unique `_id`.
  - `--status` reads counts, distinct dates and the newest log rows only.
- **FFWC revisions:** every observed state is kept. A→B→A is 3 events, chained by `previous_event_id`.
  - `collect_ffwc_daily.py --replay` recovers readings from stored pages after an interrupted run.
- **FFWC identity:**
  - Name collisions no longer block a page; each row gets a separate key with `identity_status: name_collision_unresolved`.
  - Renames are candidates only (`ffwc.identity_report`). Nothing is merged.
- **Missing days:** `collect_ffwc_daily.py --gaps` reports missing days and records the ones the live page can no longer provide (`ffwc_gaps`).
  - `ffwc.backfill_snapshot` archives an operator-saved page.
- **Backup account:** the optional `archive_backup_reader` (read-only) is created when `ARCHIVE_BACKUP_PASSWORD` is set during provisioning.
- **Rehearsal:** `scripts/archive/rehearse_activation.py --out FILE` runs the whole activation sequence on a disposable `--auth` MongoDB. It never touches production.
