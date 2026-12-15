# Scheduler activation guide (operations)

Status: **prepared, not activated.** Every step that needs approval is marked **[APPROVAL]**. Rationale: `ARCHIVE_SCHEDULING_DESIGN.md`, storage: `ARCHIVE_STORAGE_DESIGN.md`.

## Checklist to activate

1. **[APPROVAL]** Decide the sink (Atlas insert-only, or a machine with the file sink). Decide the GFS record shape (see storage design: one-document-per-vintage is recommended). Until decided, do not activate: at the current shape GFS grows about 1.4 GB a year.
2. **[APPROVAL]** Create the Atlas user `archive_writer` (insert, find, createIndex on `archive_*` only) and a read-only user for `rain_forecast_hourly`.
3. **[APPROVAL]** Add repository secrets `ARCHIVE_MONGODB_URI` (and the read one). Change the workflow to use them (the file currently uses `MONGODB_URI`).
4. **[APPROVAL]** Decide whether the demonstrated revision-duplicate defect is fixed first (recommended).
5. **[APPROVAL]** Take the first snapshot or dump method for backup (storage design, "Backup and restore").
6. **[APPROVAL]** Merge the workflow file to `production` (it is manual-only at that point).
7. Dry run on a scratch database first: `python scripts/archive/run_daily_archive.py --source-uri ... --sink-uri <scratch> --sink-database <scratch> --allow-remote`; check counts; repeat; counts do not change.
8. **[APPROVAL]** First live run from the Actions tab with `confirm_remote_write` ticked. Check `archive_ffwc_observations`, `archive_gfs_forecast_vintages`, `*_batches`. Run again: `skipped_existing` equals what was offered.
9. **[APPROVAL]** Create the cron-job.org job: POST `https://api.github.com/repos/<owner>/<repo>/actions/workflows/archive-hydro.yml/dispatches`, headers `Accept: application/vnd.github+json`, `Authorization: Bearer <token>`, body `{"ref":"production","inputs":{"confirm_remote_write":"true"}}`, daily 05:00 UTC, email on failure. Expect HTTP 204. Token: fine-grained, this repository only, Actions read/write.
10. Watch three consecutive days: green runs, FFWC table dates 3 consecutive, GFS vintages added.

## Disable

Pause the cron-job.org job (or delete it). Optional: Actions > Archive hydrological source data > Disable workflow. Revoke the token. Archived data is kept.

## Backfill

- **FFWC:** no backfill from the public page. Historical data only through the FFWC/BWDB requests (`../data_requests/`).
- **GFS Open-Meteo:** only what is still in `rain_forecast_hourly` (3 days): run `archive_gfs_vintages.py` now; it is idempotent.
- **NOAA GFS:** the bucket appears to hold runs from about 2021-03-22 (HEAD checks). A backfill needs a downloader (hardened `gfs_fetch.py`), a storage place for 60 MB per run, and a read of the AWS terms: **not built, [APPROVAL]**.
- **Package sidecars:** `archive_gfs_noaa_sidecars.py <folder>` indexes the 14 pilot runs (local only; done).

## Monitor

```bash
cd Backend
python scripts/archive/collect_ffwc_daily.py --status        # freshness, consecutive failures, missing dates (add --sink-uri ... for Atlas)
```
Look for: `freshness: fresh`, `consecutive_failures: 0`, `missing_table_dates: []`. Also read `ffwc_fetch` log rows' `quality.issues`. Weekly is enough; the GFS deadline is 3 days.

## Recovery after a bad day

Re-run the workflow by hand: safe, idempotent. If the FFWC page was missed for more than a day, the gap is permanent in our archive; record it (the status report lists missing table dates) and ask FFWC for the bulletin.

## TASK 06 update (2026-12-15)

This replaces the earlier secret guidance. The workflow no longer uses the app's `MONGODB_URI`.

**Steps:**
1. **Accounts:** an administrator runs `scripts/archive/provision_archive_access.py`, or creates the same roles in the Atlas UI. This gives `archive_writer` (find and insert on `archive_*` in `rokkha_archive`) and `archive_source_reader` (find on `climate_shield.rain_forecast_hourly`).
2. **Secrets:** add the repository secrets `ARCHIVE_MONGODB_URI` (writer) and `ARCHIVE_SOURCE_MONGODB_URI` (reader).
3. **Backup:** take one backup and test a restore into an empty scratch database: `backup_archive.py` / `restore_archive.py`.
4. **Activation:** only then, with explicit approval, run the workflow manually and later enable the timer.

See TASK_06 report sections 8, 9 and 14.
