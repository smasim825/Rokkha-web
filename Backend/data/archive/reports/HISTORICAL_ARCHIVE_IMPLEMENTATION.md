# Historical archive: what is implemented

All code is under `Backend/app/modules/hydro_archive/` and `Backend/scripts/archive/`. Nothing is wired into the API, the
model, alerts, SOS or the rescue workflow. Nothing is scheduled.

## Components

| Piece | File | Status |
|---|---|---|
| Append-only sinks (file, insert-only Mongo) | `sinks.py` | works, tested on temp folders and a throw-away test database |
| FFWC public table collector | `ffwc.py`, `scripts/archive/collect_ffwc_daily.py` | works; real run archived 116 stations, 232 records |
| GFS vintage archive from `rain_forecast_hourly` (Open-Meteo GFS) | `gfs.py`, `archive_gfs_vintages.py` | works; 28 vintages, 24,576 records. **Run time unknown.** |
| NOAA GFS run provenance (true init time) | `gfs_noaa.py`, `archive_gfs_noaa_sidecars.py` | works on the 14 pilot sidecars; **no GRIB decoding** and no new downloader |
| Station master data | `station_master.py`, `build_station_master.py` | works; 0 verified links |
| Package reconciliation | `reconcile_data_package.py` | works |
| Daily runner | `run_daily_archive.py` | FFWC then Open-Meteo GFS, independent steps, exit 1 if any failed |

## FFWC collector (phase 3)

- Source: `http://old.ffwc.gov.bd/ffwc_charts/waterlevelobs.php`, one public page, no login. No token, key or credential is used.
  Embedded tokens in FFWC's JavaScript were deliberately ignored. The API (`api.ffwc.gov.bd`) needs registration and is blocked.
- Original page saved byte for byte (base64) once per distinct content (`ffwc_raw`).
- Per reading: station name, river, basin, raw text, cleaned value, unit mMSL, danger level, `observed_at` (source time, 06:00 Bangladesh time
  assumed, not stated on the page), `fetched_at` (collection time), `table_date`, snapshot sha256, quality flags.
- `-`/empty = missing, `0.00` = `SUSPECT_ZERO`; both stored with `value: null`. Never zero.
- Same reading, same text: skipped. Same reading, different text: stored as a `..|rev|<time>` record with `revises` and `previous_value_raw`.
- Failures (network, HTTP error, empty, unparseable, no unit, storage error) write a log line; the collector never raises and earlier records are never touched.
  **Found and fixed during TASK 05:** a storage error while saving the raw page used to escape the collector. It is now logged like any other failure.
- Backfill is **not possible** from this page (two days only). Historical FFWC data needs the FFWC/BWDB requests.

## GFS (phase 4)

Two different things are archived, and they must not be confused.

**A. Open-Meteo GFS hourly rain (what Rokkha uses)**: the API does not report the model initialisation time. Each vintage is identified by
`fetched_at`; `model_run_time` is `null`; `lead_hours = valid_time - fetched_at`; hours at or before the fetch time are flagged `before_fetch` (960 of 24,576).
`build_series_as_of` uses only vintages fetched at or before the issue time and never the `before_fetch` hours. Retrieval time is **not** presented as run time.
**Fixed during TASK 05:** a vintage that reached the archive in two parts made the second batch collide on its name; batch names now carry a digest of their records.

**B. NOAA GFS runs (`gfs_noaa.py`)**: here the model init time is known (object path `gfs.YYYYMMDD/HH/` and every idx `d=YYYYMMDDHH`). Kept apart:
`init_time`, `available_at` (S3 Last-Modified, about +3.6 h), `retrieved_at`, `valid_time` (= init + lead). Also stored: model name, grid (721x1440, 0.25 degree), variables, units
(APCP kg m-2, TMP K), source object keys, byte ranges, file sha256 and size, retrieval times. `model_version` is `null` (the source does not state it).
As-of reconstruction uses `available_at <= issue time`: a run is not usable before it was published, and a December backfill of an August run is still usable at its August publication time.

### Assessment of `scripts/gfs_fetch.py` (in the data package)

Good: byte-range extraction via the published `.idx`, a provenance sidecar per run, one file per cycle (no overwrites between cycles), skip when a sidecar exists.
Gaps before it can be a repeatable archive:

| Gap | Risk | Suggested change |
|---|---|---|
| Sidecar is the only "done" marker, GRIB written first, non-atomically | a crash after the GRIB and before the sidecar leaves a half file that is silently overwritten next run; a crash mid-GRIB leaves a short file | write to `.tmp`, fsync, rename; write the sidecar last; verify size |
| `if end is None: continue` | the last message in an idx (if it is wanted) is dropped silently | fetch to end of object or fail loudly |
| No check that the downloaded range length equals the idx range | partial responses accepted | compare `Content-Length`/`Content-Range` |
| Retries without back-off or distinction of 404 vs error | hammering; a not-yet-published run looks like an error | wait for the idx, back-off, treat 404 as "not yet" |
| Whole file re-read for sha256; `utcnow()` | memory and deprecation | stream hash; timezone-aware times |
| Two APCP messages per lead are concatenated without labels | later users mistake windows | keep per-message window (now recorded from the idx) |
| Global 0.25 degree fields (60 MB per run), no subsetting | 2 runs/day = about 44 GB/year | needs object storage or a Bangladesh-region subset; **not Atlas** |
| No source terms recorded | -- | record the AWS Open Data terms URL; terms not yet read |

**Not built:** a new downloader. Building it would start collecting about 60 MB per run from an external bucket and needs a storage decision first (see `ARCHIVE_STORAGE_DESIGN.md`).

### Is historical backfill possible?

I checked the public bucket with HEAD requests (index files only, no data downloaded):

| Run | Found |
|---|---|
| 2021-03-22 00Z | 404 |
| 2021-03-22 12Z | exists (first run seen) |
| 2021-03-23, 2022-06-15, 2024-01-01, 2025-07-01, 2026-08-01 (00Z) | exist, `Last-Modified` about 3.6 h after init |

So **runs from about 2021-03-22 onward appear to be available** on the same bucket. This is a spot check, not a full map; gaps are possible. Old `Last-Modified` values
could reflect a later re-upload, so `available_at` for old runs is a best bound, not proof. The pilot of 14 runs (1-7 Aug 2026) was retrieved on 2026-12-15 from the same place,
which shows backfill works in practice. Whether the bucket also carries the same grids for the whole period was not checked.
**Not promised:** a complete archive. Volume is the practical limit (60 MB x 2 runs x 5.7 years is about 250 GB for the 3-hourly leads of two variables).

## Data categories kept apart

| Category | Where | Never mixed with |
|---|---|---|
| Physical observations | `ffwc_observations` (`record_class: physical_gauge`) | GloFAS cells |
| Modelled river discharge | existing `river_discharge_daily` (not touched) | observations |
| Weather forecasts | `gfs_forecast_vintages`, `gfs_noaa_runs` | ERA5 |
| Reanalysis | existing `rain_daily` (ERA5), not touched | forecasts |
| Satellite observations | package files only, not imported | everything else |
| Derived geography | HydroSHEDS (geometry disabled) | public API |
| Unverified third party | NLRC/510 in station master (`third_party_unverified`) | official lists |

## Files changed or added in TASK 05

Added: `hydro_archive/gfs_noaa.py`, `hydro_archive/station_master.py`, `scripts/archive/{reconcile_data_package,build_station_master,archive_gfs_noaa_sidecars}.py`,
`tests/test_archive_recovery.py`, `tests/test_archive_foundation.py`, `data/archive/reports/*`.
Changed: `hydro_archive/sinks.py` (Mongo batch provenance, read indexes, tz-aware reads), `hydro_archive/ffwc.py` (storage error handling, "-" is missing not unparseable),
`hydro_archive/gfs.py` (UTC for naive times, `before_fetch`, batch names), `scripts/archive/_common.py`, `.github/workflows/archive-hydro.yml`, `.gitignore`, `data/archive/README.md`.
