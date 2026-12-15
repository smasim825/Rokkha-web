# Archive production readiness audit

Date: 2026-12-15. **Audit and preparation only.** Nothing was activated, written to production, committed, pushed or deployed.
Worktree `rescue-assignments` (HEAD `ae07fbd`), many other uncommitted files that belong to other work and were left alone.

## Verdict

**NOT READY to activate.** The collectors, the dedup keys and the recovery paths work and are tested. Four things block activation and need a decision:

1. **Storage shape.** Open-Meteo GFS vintages grow about 1.4 GB a year at the current record shape: too big for Atlas free tier and wasteful. Needs a decision (storage design recommends one document per site and vintage).
2. **Credentials.** The workflow uses the application's full-rights `MONGODB_URI` for writing. A dedicated insert-only user is recommended and not created.
3. **Revision duplicates.** A demonstrated defect (repeated identical revisions); fix awaits approval.
4. **No backup/restore procedure has been exercised.**

## What was verified (by reading the code and running it)

| Claim in the TASK 04 summary | Verified |
|---|---|
| Append-only, never overwrites | yes: file batches immutable, Mongo insert-only (no update/delete in the class; test) |
| Idempotent | yes (both sinks) |
| Failures leave records intact | yes, 5 failure kinds; one more path found (storage error on the raw page) and fixed |
| `run_daily_archive.py` path in the task text (`Backend/scripts/run_daily_archive.py`) | the file is at `Backend/scripts/archive/run_daily_archive.py` |
| Workflow is dispatch-only | yes; also refuses unless `confirm_remote_write`; schedule commented |
| "About 1.5 MB a day" in the README | **wrong**: measured 4.1 MB a day (GFS 3.9 + FFWC 0.18). Corrected. |
| `model_run_time` unknown for Open-Meteo GFS | yes; **recoverable only from NOAA** (new `gfs_noaa.py`) |

## Questions asked, short answers

| Question | Answer | Detail |
|---|---|---|
| Collection names, schemas, unique keys? | defined, tested on scratch DB | storage design |
| Batch provenance? | `_batch` on records + `archive_*_batches` manifests (added) | storage design |
| Revision handling? | works, one demonstrated defect | storage design, recovery report |
| Write permissions? | dedicated insert-only user recommended; not created | storage design, **[APPROVAL]** |
| Size per day / year? | 4.1 MB / day, about 1.5 GB / year as built; about 0.15 GB / year with the recommended shape | storage design |
| Backup / restore? | plan written, **not tested** | storage design |
| Retention? | keep everything; deletion only by approved manual action | storage design |
| Partial-write recovery? | tested on both sinks | recovery report |
| Duplicate execution? | safe (server-side unique `_id`, batches skip existing); concurrency group in the workflow | recovery report |
| Can the NOAA model init time be recovered? | **Yes, for NOAA files**: path and idx `d=` carry it, 14 of 14 sidecars agree. **No for Open-Meteo data**, which stays `null`. | `HISTORICAL_ARCHIVE_IMPLEMENTATION.md` |
| Four times kept apart? | `init_time` / `available_at` / `retrieved_at` / `valid_time` + `lead_hours` | `gfs_noaa.py` |
| Can reconstruction leak later information? | no: as-of uses `available_at <= issue time` (NOAA) or `fetched_at <= issue time` (Open-Meteo), and excludes hours before fetch; tests include publication-lag, backfill and unknown-availability cases | `test_archive_foundation.py` |
| Scheduling option? | cron-job.org dispatch at 05:00 UTC, GitHub schedule as optional backup | scheduling design |

## Actions that need your approval (nothing below has been done)

| # | Action |
|---|---|
| 1 | Choose the sink (Atlas insert-only vs a persistent machine). |
| 2 | Choose the GFS record shape / frequency (recommended: one document per site and vintage). |
| 3 | Create `archive_writer` Atlas user (insert, find, createIndex on `archive_*`) and a read-only user. |
| 4 | Add repository secrets; edit the workflow to use them. |
| 5 | Approve fixing the revision-duplicate defect (and the unguarded log write). |
| 6 | Merge `archive-hydro.yml` to `production`. |
| 7 | First live run with `confirm_remote_write`. |
| 8 | Create the cron-job.org job and its token. |
| 9 | Backup method and a tested restore. |
| 10 | Read the AWS Open Data / NOAA terms before any NOAA download; choose storage for 60 MB per run. |
| 11 | Send (or not) the BWDB, FFWC, CWC requests. |
| 12 | Verify any station link (needs documents, not names). |

## Exact activation checklist

See `SCHEDULER_ACTIVATION_GUIDE.md`.

## TASK 06 update (2026-12-15)

**Resolved in TASK 06:**
- FFWC revision duplicates.
- Log failures that were silently lost (Mongo sink) or raised out of the collector (file sink).
- The full-rights `MONGODB_URI` in the workflow; dedicated restricted accounts are now designed and tested on a disposable server.
- Batch states.
- The file-sink race.
- Backup and restore, now with a tool and verification.

**Remaining blockers (owner approval needed):**
- Choose the storage shape and database.
- Create the Atlas roles and users.
- Add the `ARCHIVE_MONGODB_URI` and `ARCHIVE_SOURCE_MONGODB_URI` secrets.
- Choose a backup location and schedule.
- Rotate the Groq key.
- Merge the workflow and do a first manual run.
- Set up the cron-job.org timer.
- Cap the `existing()` scan.

See TASK_06 report section 14.
