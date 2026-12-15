# Data quality and source health

Checks live in `ffwc.check_snapshot`, `gfs_noaa.check_run`, `station_master.find_conflicts` and `reconcile_data_package.py`.
Findings are stored beside the data (fetch log) and never change a value.

## Check coverage

| Requirement | Check | Where |
|---|---|---|
| Duplicate records | unique `_id`; same key, same text skipped | sinks, ffwc, gfs |
| Invalid dates | future table date, unexpected column dates, impossible cycle hour | ffwc, gfs_noaa |
| Unexpected units | page must state mMSL; GFS units APCP/TMP | ffwc, gfs_noaa |
| Missing observations | `-` and empty kept as `value: null`; gaps in table dates | ffwc.status_report |
| Implausible values | outside -5..100 mMSL, jumps over 3 m, danger level outside 0..150, mostly-zero share over 90% | ffwc |
| Station identity conflicts | repeated names/IDs, new and missing stations versus last snapshot | ffwc, station_master |
| Revised source records | revision records with `revises` | ffwc |
| Stale sources | table older than 2 days; `freshness`; consecutive failures | ffwc.status_report |
| Partial downloads | size mismatch, missing leads or variables | gfs_noaa |
| Checksum mismatches | file sha256 versus sidecar; package checksums | gfs_noaa, reconcile |

## Findings on the real data (2026-12-15)

| Source | Finding | Severity |
|---|---|---|
| FFWC observed table (table date 2026-12-13) | 116 stations, 232 readings. **177 (76%) are `0.00` and flagged `SUSPECT_ZERO`; only 55 readings (24%) carry a value.** The mostly-zero alarm is at 90% and did **not** fire. | high: the alarm threshold may be too lax; a dry-season snapshot looks mostly "no reading". Decide on a lower threshold once more days are archived. |
| FFWC | No column-date, unit, future-date or duplicate-name problems; no value above or below the plausible range. | none |
| FFWC | One snapshot only: no revision, jump or availability history can exist yet. | info |
| GFS Open-Meteo vintages | 24,576 records, 0 duplicate IDs, 0 missing, 0 negative, max 6.5 mm/h, 960 `before_fetch` (3.9%). 28 vintages, about 7 per day, over 4 days. | info |
| GFS NOAA pilot (14 runs) | init time = idx time in all 14; availability 3.5-4 h after init; 120 messages each; all leads 3..120 present. `FILE_ABSENT` (GRIB not on this machine) and `APCP_DAY_LABEL_PRESENT` only. | GRIB integrity **unverified** |
| Package | see `DATA_PACKAGE_RECONCILIATION.md`: 78/78 present files match; 14 GRIB + 1 UNOSAT zip absent; SW55.1 datum conflict; "88" not reproducible. | medium |
| WFP rainfall | 296 `prelim` rows will be revised; value definitions from the HDX record | info |

## Source availability (known)

| Source | State |
|---|---|
| `old.ffwc.gov.bd/.../waterlevelobs.php` | reachable from this machine; the package's author got HTTP 503 from another network |
| FFWC API | registration needed, not requested |
| BWDB hydrology | paid, registered; not requested |
| CWC / India-WRIS | HTTP 401 / unreachable; no request sent |
| NOAA GFS bucket | reachable, no login |
| Open-Meteo | reachable; the app's own daily update feeds `rain_forecast_hourly` |

## Not checked

PDF table contents, satellite geometry and quality flags, GRIB message contents, NOAA terms of use, NLRC level units.
