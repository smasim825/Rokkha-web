# Archive scheduling and security design

Nothing is scheduled. `.github/workflows/archive-hydro.yml` has only `workflow_dispatch`; its `schedule:` block is commented out.

## What exists and what it constrains

- Backend on Render, `render.yaml`, branch `production`. It does not run jobs.
- `daily-update.yml` (GitHub Actions) runs `scripts/daily_update.py`; the real start comes from **cron-job.org** calling `workflow_dispatch` at 03:30 UTC (09:30 Dhaka) with a fine-grained token (Actions read/write, this repository only, 90-day expiry, about 2027-02-16). GitHub's own cron is a late backup (it once started 7-9 hours late).
- The daily update prunes `rain_forecast_hourly` to 3 days, so the Open-Meteo GFS archive has a hard 3-day deadline; FFWC's table has a 2-day window.
- GitHub runners are discarded after every run.

## Options compared

| Option | Reliability | Security | Cost / effort | Verdict |
|---|---|---|---|---|
| GitHub `schedule:` only | poor: observed 7-9 h late, may skip | no new secret | none | acceptable only as a **backup** because the work is idempotent and has a 2-3 day window |
| Manual `workflow_dispatch` | depends on a person | no new secret | none | use for the first test and for backfill |
| **cron-job.org -> `workflow_dispatch`** | proven for the daily update since 18 Nov | one more cron job; reuses the existing token (or a separate one) | 5 minutes | **recommended** |
| Always-on machine with cron | good if the machine is reliable | credentials on that machine | ongoing | alternative for the file sink |
| Render cron job | n/a (current plan has none) | -- | paid | not now |

**Recommended:** cron-job.org at **05:00 UTC (11:00 Dhaka)**, plus the commented GitHub `schedule` as a backup if wanted.
05:00 UTC is after the 03:30 daily update has finished writing `rain_forecast_hourly` (so that vintage is captured) and after the 06:00 Bangladesh-time readings are posted. It leaves a 2-day margin for FFWC and a 3-day one for GFS. Do not start it before the daily update ends: the two would read and write the same Atlas at the same time.
The workflow has its own `concurrency` group and a 25-minute timeout; the collection step retries once after 5 minutes. The retry is safe because every write is skipped if already stored.

## Token and secret handling

| Item | Setting |
|---|---|
| GitHub token for cron-job.org | fine-grained, **this repository only**, permission **Actions: read and write** only, **no** contents, no admin. Prefer a **separate** token for the archive so that revoking one does not stop the other (cost: one more expiry date to track). If the existing token is reused, note that it expires about 2027-02-16 and both jobs stop together. |
| Where it lives | in the cron-job.org Authorization header only. Never in the repository, a chat or a log. |
| Workflow `permissions` | `contents: read` (already set). The job does not need to commit. |
| MongoDB credential for the sink | **new** database user `archive_writer`, `insert`+`find`+`createIndex` on `archive_*` only (no update/remove/drop), stored as repository secret `ARCHIVE_MONGODB_URI`. |
| Read credential for `rain_forecast_hourly` | read-only user on that collection, or the existing app secret `MONGODB_URI` if a separate user is not worth it; the script uses `find` only. |
| Secret exposure | the script receives URIs on the command line (GitHub masks secrets in logs). Safer: pass them as environment variables. Change if approved. |
| Fork pull requests | repository secrets are not given to forks. The workflow also requires a typed confirmation input. |

**Current workflow uses `MONGODB_URI` for both reading and writing** (the application's full-rights credential). That is the one setting I recommend changing before activation.

## Failure notifications

- GitHub shows red runs and (by default) emails the person whose action triggered a failed run. For `workflow_dispatch` started by cron-job.org that is the token owner, so their GitHub notification settings (Actions, failed workflows) decide whether anyone is told. I have **not verified** this; confirm by deliberately failing one run.
- cron-job.org reports failure only if the **dispatch call** fails (HTTP not 204), not if the workflow later fails. Turn on its email-on-failure for that job.
- Add a freshness check that someone looks at (cheapest): `collect_ffwc_daily.py --status` prints `freshness`, `consecutive_failures` and missing table dates; a weekly look is enough while the GFS deadline is 3 days. A badge or alert is optional work that I did not build.
- The run exits 1 if any step failed (FFWC or GFS), so the red mark appears even when the other step succeeded.

## Retry and timeout behaviour

Source down (FFWC): the step fails and exits 1, one retry after 5 minutes, then red. Nothing is written for that day, but the table always carries two days, so the **next** day's run still captures the missed day (its first column). Two missed days in a row are lost for good.
Open-Meteo/Atlas down: nothing is lost if it returns within 3 days (the vintages are still in `rain_forecast_hourly`).
Timeout 25 minutes (normal run: under one minute).

## Disable

Pause or delete the cron-job.org job; comment out `schedule:`; or disable the workflow in GitHub (Actions > the workflow > ... > Disable). Archived data stays. Revoke the token to be sure.
