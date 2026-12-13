# FFWC annual flood report data, 2010-2025

Extracted by software from the 16 FFWC annual flood reports (PDF). Not edited by hand, except the name fixes listed below.

**Credit (required on screen):** Flood Forecasting and Warning Centre (FFWC), Bangladesh Water Development Board (BWDB), Annual Flood Reports 2010-2025.
Report PDFs: https://api.ffwc.gov.bd/assets/annual-reports/annualYY.pdf (YY = 10..21) and annual22-draft ... annual25-draft.pdf

## Files
| File | What it holds | Size |
|---|---|---|
| ffwc_station_peaks.json | Peak water level (mPWD) and date for each river gauge station and year | small, load at start |
| ffwc_station_records.json | Danger level, record-high level and date, new records, per station and year (the report's "important stations" table) | small |
| ffwc_stations.json | One entry per station (id, river, basin, years reported, location where verifiable) | small |
| ffwc_narratives.json | Narrative passages (summary, rainfall, river situation, inundation, special events) with year, PDF page and section | 1.4 MB, load lazily when the chatbot opens |

## Coverage
| Year | Station peak rows | Record/danger-level rows | Narrative passages | Status |
|---|---|---|---|---|
| 2010 | none (no table) | 35 | 97 | final |
| 2011 | 73 | 33 | 112 | final |
| 2012 | 73 | 31 | 110 | final |
| 2013 | 73 | 32 | 123 | final |
| 2014 | 84 | 28 | 111 | final |
| 2015 | 85 | 33 | 152 | final |
| 2016 | 86 | 34 | 111 | final |
| 2017 | 85 | 38 | 137 | final |
| 2018 | 90 | 38 | 166 | final |
| 2019 | 90 | 39 | 168 | final |
| 2020 | 99 | 43 | 171 | final |
| 2021 | 90 | 43 | 155 | final |
| 2022 | 90 | 103 | 183 | DRAFT |
| 2023 | 109 | 105 | 176 | DRAFT |
| 2024 | 115 | 103 | 213 | DRAFT |
| 2025 | 116 | 101 | 196 | DRAFT |

Total: 1358 peak rows, 839 record rows, 122 distinct stations, 2381 narrative passages.

## Known limits (read before building on this)
1. **2010 has no station peak table.** Its report has no consolidated peak-date table. Only record/danger-level rows and narrative are included.
2. **2022-2025 are DRAFT reports** on FFWC's site. Every row carries `draft: true`. Show "draft" next to those figures.
3. **Danger levels change between reports.** Kurigram (Dharla) was 26.50 m in the 2021 report and 26.05 m in 2024. Always use the danger level from the same year's rows, never one year's value for another.
4. **Record-high values are restated in later reports** (Dalia on the Teesta: 53.30 m on 20 Oct 2021 in the 2021 report, 52.90 m in the 2024 report). Quote the year you cite.
5. **Peaks and dates only.** There is no daily series. The reports show daily hydrographs only as pictures.
6. **Three values are flagged** (`flag` field) as unusual against the same station in other years. They are in the PDFs as printed and may be typos: Parshuram 2011 (88.67 m), Nayarhat 2012 (17.05 m), Hatboalia 2021 (20.20 m). Do not show them as fact without a caveat.
7. **Station locations are incomplete.** 52 stations have a town-level location (from FFWC's own website station list), 7 have only their district's centre, and 63 have no location. The reports contain no coordinates. Show unplaced stations in a list, not on the map, until official coordinates are obtained.
8. **Names merged.** Spelling variants were merged into one station (for example Barisal/Barishal, Chittagong/Chattogram, Gorai Rail Bridge / Gorai-RB, Hardinge Bridge / Hardinge-RB, Debiddar / Debiddar (Jibanpur)). Four 'Atrai Rly Br.' record rows are not linked to a station.
9. **Cite by PDF page.** `pdf_page` is the PDF's own page number. The page printed on the sheet is usually one lower.
10. Water levels are in metres above the PWD datum (mPWD).

## Checks done
Parsed rows were checked against rendered PDF pages (2016 page 43: 42 of 42 rows; 2024 page 63: 51 of 51 rows), station-number sequences are complete for every year 2011-2025, and no date falls outside its report year. Only two pages were compared by eye, so treat other pages as machine-extracted.
