# Data package reconciliation

Package: `Rokkha_Data_package.zip`, found at `~/Downloads/Rokkha_Data_package.zip` and already extracted (untracked) at
`~/Rokkha/Rokkha_Data_package/Rokkha_Data/` in the main checkout. It is not in the repository and must not be added to it.
Run on 2026-12-15 with `scripts/archive/reconcile_data_package.py` (read-only, standard library). Nothing in the package
was edited. Differences are reported, not corrected.

## Verdict

The package is internally consistent where files exist: **78 of 78 present checksummed files match `SHA256SUMS.txt`**,
the 24 download-log digests match, and the manifest paths for single files all exist. The discrepancies are about what is
claimed versus what was delivered, and about two numbers I could not reproduce.

## Discrepancies

| # | Item | Catalog / manifest says | Found | Effect |
|---|---|---|---|---|
| 1 | GFS GRIB files | "14 GFS runs ... all 14 open and show 40 + 80 messages" | **0 of 14 GRIB files are in the package** (README says they were left out). Only the 14 JSON sidecars exist. Their `sha256`, size and message counts are claims I cannot verify here. | GFS pilot can be indexed (provenance only), not decoded or checked. |
| 2 | UNOSAT shapefile | Manifest: `SAT-UNOSAT-2024-07a` "Downloaded" | `TC20240502BGD_SHP.zip` is in `SHA256SUMS.txt` but absent. Only the `.xlsb.xlsx` table is present. | "Four spatial flood products": **three have geometry on disk** (EOS 2019, EOS 2023, NLRC 2017 adm4). The UNOSAT geometry is missing. |
| 3 | Exact-name matches | 88 FFWC names equal a BWDB station name | I get **86** (case-insensitive, trimmed) or **90** (letters and digits only). 88 reproduces under neither rule. The rule behind 88 is not stated. Also 4 names match only under the looser rule (GOALKANDA, CHAK RAHIMPUR, CHAPAI-NAWABGANJ, NARAYAN HAT). | Treat all as candidates; the count depends on the rule. |
| 4 | `SW55.1` | "appears twice" (duplicate) | The two rows are **not identical**: Rathandanga, Chitra, Narail, but the datum remark differs: `SOB = PWD + 1.33 m` in one and `SOB = PWD - 1.33 m` in the other (both "Before 01/01/2023"). | One is probably a typo, but which cannot be told from the data. Kept as two records, flagged `SOURCE_ID_REPEATED`. Do not use SW55.1 levels until BWDB confirms the datum. |
| 5 | Manifest completeness | 31 rows, "paths match files on disk (22 found, 0 missing)" | 8 rows point at folders and put prose in the `sha256` column; 10 rows are blocked sources with no path. | The path check only covered the 22 file rows. Not an error, but the manifest cannot be machine-verified as a whole. |
| 6 | "Verified physical gauges: 0 fully verified" vs two stations with coordinates | consistent | SW273 and SW90 coordinates are confirmed from the official sample PDFs and agree with the BWDB list (ID, name, district, upazila). | They have an official ID + official coordinates + a 2025 sample. They are **not** verified for FFWC: no official link to an FFWC name exists. |
| 7 | FFWC `rhwl_m_msl_raw` | listed with "danger level" | This column is the **record high water level**, not a reading. 20 values are `-`, 6 danger levels are `-`. | Must never be loaded as an observation. Stored as `record_high_water_level_mmsl`. |
| 8 | FFWC old observed table | "Unavailable (HTTP 503)" | It **is** reachable from this machine (TASK 04 archived it: 116 stations). | Availability depends on network. Keep the daily collector. |
| 9 | NLRC/510 sheet | "98 stations, 98 of 98 inside Bangladesh" | 98 rows confirmed. Longitude 88.07-92.48, latitude 21.77-26.33 (a bounding-box check, not a border check). The sheet has "Water Level", an unnamed blank column, "Highest Water Level" and "Danger Level" **with no units stated**. | Coordinates are third-party and unverified. Units of its levels are unknown (not assumed to be mMSL). |
| 10 | WFP column meanings | "not checked" | From the HDX record: `rfh` 10-day rainfall mm, `r1h`/`r3h` 1- and 3-month rolling mm, `*_avg` long-term averages, `rfq/r1q/r3q` anomaly %. Source: CHIRPS v2 and CHIRPS-GEFS forecast, by admin unit. | **Satellite-gauge rainfall estimates (class: reanalysis-like), not observations at a gauge.** Latest rows are revised later: 296 rows are `prelim` (2026-11-01 to 2026-12-01; last `final` 2026-10-21). |
| 11 | GFS APCP | "total precipitation (two accumulation windows per lead)" | Each lead holds **an interval window and a running total**, both labelled `APCP:surface`: f003 `0-3` (twice, one equal to the other), f006 `0-6`, then e.g. f009 `6-9` and `0-9`, f012 `6-12` and `0-12`, ..., f120 `114-120` and `0-5 day`. Interval windows are 6 h after f006, not 3 h. | Anyone treating APCP as 3-hourly would be wrong by up to 2x. The parser classifies each window. |
| 12 | GFS sidecars | issue time per run | Sidecar issue time = `d=` time in every idx line, for all 14 runs. S3 `Last-Modified` is 3.5-4 h after init. | Init time is recoverable and consistent. |
| 13 | Missing from the package | -- | `fbullev.pdf` (not kept), two UNOSAT 2024 sets (not fetched), CWC book, GloFAS, ERA5. | Listed as blocked in the manifest; no discrepancy. |

## Station inventories

| List | Records | IDs | Coordinates | Notes |
|---|---|---|---|---|
| BWDB gauge list (xlsx) | 363 | 362 unique (`SW55.1` x2, different remarks) | none (2 official coordinates only via sample PDFs) | 138 river names, 64 districts, 17 ID shapes (`SW99.9L`, `SW999B`...). Two names sit under two IDs: Islampur (SW332, SW96), Kazipur (SW205, SW49A). |
| FFWC bulletin inventory (csv, 2 Jun 2026) | 127 | none | none | no duplicate names. Derived file. |
| NLRC/510 (xlsx, 2017) | 98 | none | 98 third-party | CC BY. Unverified. |
| BWDB sample PDFs | 2 stations | SW273, SW90 | official | samples only; not continuous series |

## Licensing check

`LICENSING_AND_ATTRIBUTION.md` matches the saved HDX records: CC BY (EOS 2019/2023, NLRC 2017, WFP rainfall), CC BY-IGO (OCHA
boundaries), CC BY-SA (UNOSAT). BWDB and FFWC state **no licence**: no redistribution, internal research use only until
BWDB/FFWC answer (draft requests in `../data_requests/`). NOAA GFS terms were not read by the package author; I did not
read them either (see open items). HydroSHEDS: unchanged from TASK 02, geometry stays disabled. Seven HDX package JSONs are
present for 7 licensed products; the NLRC "flood levels" record and the 2017 geolocation resource share one record.

## Open items I could not settle

- The rule behind "88" exact matches.
- Which `SW55.1` remark is right.
- Whether GFS GRIB sidecar checksums are true (files absent).
- NOAA GFS / AWS Open Data terms (not read).
- Whether the NLRC danger levels are mMSL.
