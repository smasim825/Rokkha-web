# Water-level forecasting: data readiness (2026-12-15)

**Decision: READY FOR DISCHARGE FORECASTING ONLY** (an isolated experiment on *modelled* discharge).
**A water-level forecast is NOT possible today, and nothing here may be shown as one.**

Figures come from the stored records, counted by `scripts/forecasting/inventory_sources.py` (read-only: count/aggregate queries
on the MongoDB named in the env file) and from the saved files. Re-run it to refresh `data/forecasting/outputs/inventory.json`.

## 1. Source by source

| Source | Type | Records | Date range | Frequency | Missingness (from records) | Units / timestamp | Coverage | Training | Live inference |
|---|---|---|---|---|---|---|---|---|---|
| **FFWC public water-level table** | observed (water level) | 116 stations, 232 readings, **1 saved snapshot** (2026-12-13) | readings for 2026-12-12 and 2026-12-13 | one table, 2 daily readings at 06:00 | 55 valid (23.7 %); **177 suspect 0.00 (76.3 %)**; 87 of 116 stations show only 0.00 | mMSL; 06:00 local, time zone not stated on the page (UTC+6 assumed) | 116 station names, 0 official IDs, 0 coordinates | **No**: two days cannot make a series | No |
| FFWC forecast table | forecast | 82 rows, saved raw, not parsed into values | 2026-12-13 | unknown (page does not explain extra column or dates) | not computed | mMSL | 82 names | No | No |
| **GloFAS discharge, reanalysis** (stored `river_discharge_daily`, `is_forecast=false`) | **modelled** (LISFLOOD forced by ERA5) | 34,695 rows, 9 cells, 3,887 days per cell | 2016-01-01 to 2026-11-19 | daily mean | 0 flagged missing; 121 of 4,008 calendar days absent per cell (3.0 %), all cells identical | m3/s, UTC day | 9 grid cells (not gauges) | **Conditional**: discharge experiment only; target is a model output | Conditional: the model's values may be revised (intermediate vs consolidated) |
| GloFAS discharge, forecast (same collection, `is_forecast=true`) | forecast (modelled) | 288 rows (9 cells x 32 days) | 2026-11-20 to 2026-12-21 | daily | n/a | m3/s | 9 cells | **No**: one row per cell and date is kept, so earlier forecasts are overwritten; no forecast vintages | Conditional |
| **ERA5 rain** (`rain_daily`) | reanalysis | 194,176 rows, 64 district points | 2016-03-01 to 2026-12-09; **only March to November each year** (17,600 rows/year = 64 x 275 days) | daily total 00-24 UTC | 0 flagged missing; 22.9 % of the calendar span absent (December-February never fetched) | mm | 64 district representative points (not catchments) | Conditional: past rain only | Conditional (ERA5 lags real time) |
| GFS recent days (`rain_recent_daily`) | model analysis of recent days | 2,624 rows (64 x 41 days) | 2026-11-04 to 2026-12-14 | daily | 0 | mm | 64 points | **No**: 6 weeks of history | Conditional |
| **GFS hourly forecast** (`rain_forecast_hourly`) | forecast | 24,576 rows, 28 fetch times | fetched 2026-12-12 to 2026-12-15, valid to 2026-12-18 | hourly, daily fetch | not computed | mm per hour | 64 points | **No archive**: old fetches are pruned, only 4 days of vintages exist | Yes for current rain (not used here) |
| Satellite flood labels (GFM) | observed flood **extent** | 36,903 district passes (26,228 labelled; 792 flood passes) | 2016-04-01 to 2026-12-13, April-November | ~every 4 days per district | passes with under half the district seen are unlabelled | share of district land | 64 districts | Not for water level (it is extent, not stage). Used by the existing production classifier only | n/a |
| Stored flood predictions (`flood_predictions`) | model output | 2,368 | 2022-06-18 to 2026-12-15 | daily | n/a | probability | 56 districts | No | n/a |

## 2. Verdict per target

| Target | Possible? | Why |
|---|---|---|
| Water level at a gauge, 24/48/72 h | **No** | 0 verified physical stations (no official ID, no coordinates), 0 historical series, at most 2 daily readings per station, 76 % of readings are suspect zeros, no verified link between a station name and a network reach. A stage target cannot be derived from discharge: no validated rating curve exists. |
| Water level relative to danger level | **No** | Danger levels exist on the FFWC page (mMSL) but there is no verified station to attach them to. |
| Discharge of the nine GloFAS cells, 24/48/72 h | **Yes, as a labelled experiment** | 9 series of about 3,300 in-season days each. The target is a model output: skill here says nothing about real river stage. |
| Satellite flood extent | Separate (existing production work) | Not a water level. |

## 3. Experiment that was run (modelled discharge only)

Definitions: issue at 00:00 UTC of day D; features only from days up to D-1; horizon h = 1, 2, 3 days (target = day D-1+h);
label = log change of discharge from the last known day; issue dates in March-November only (ERA5 exists only then);
**no rainfall forecast used** (no archive of forecast vintages: what was known at issue time cannot be rebuilt).
Chronological split by target date: train to 2021-12-31, validation 2022-2023, test from 2024 to 2026-11-19 (never used for selection).
Inputs are saved as CSV with sha256 in `data/forecasting/outputs/extract/`; run `scripts/forecasting/run_discharge_experiment.py --from-extract` to reproduce.
Model: one XGBoost regressor per horizon (depth 3, early stopping on validation). Baselines: persistence and "repeat last 1-day change".

| Horizon | Samples train / val / test | Model MAE m3/s | Model RMSE | Persistence MAE | Persistence RMSE | Trend baseline MAE | Model vs persistence (MAE) | 95 % interval of the difference (block bootstrap) | Relative MAE model vs persistence | High-flow test rows | High-flow change | Discharge-only model MAE |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 24 h | 14,850 / 4,950 / 7,326 | 358 | 1047 | 606 | 1555 | 448 | -41% | [-312, -195] | 2.7% vs 4.7% | 800 | -33% | 361 |
| 48 h | 14,850 / 4,950 / 7,308 | 798 | 2204 | 1136 | 2820 | 1165 | -30% | [-429, -255] | 6.1% vs 8.7% | 800 | -18% | 807 |
| 72 h | 14,850 / 4,950 / 7,290 | 1207 | 3170 | 1579 | 3778 | 2061 | -24% | [-491, -260] | 9.2% vs 12.1% | 800 | -10% | 1235 |

How to read this honestly:
* The test set is **modelled discharge**, a smooth reanalysis series. Beating persistence by extrapolating momentum is expected there. It is not evidence about real river stage or real forecasts.
* Rainfall and upstream inputs add about 1 % over a discharge-only model, so most of the gain is momentum, not hydrology.
* It is about 9 cells, 3 river systems, 3 years of test: Bangladesh-wide skill cannot be claimed. Per-site results are in `discharge_experiment_results.json` (Teesta and Jamuna have the largest relative errors).
* Upstream inputs use the CANDIDATE reach ordering from the hydro foundation (not verified).
* Rain features are rain at the district of each cell, not upstream catchment rain (the Jamuna, Ganges and Teesta catchments are mostly outside Bangladesh and have no rain stored).
* Retrospective only: not an operational forecast accuracy.
* **LSTM not justified**: effectively 3 independent river systems (9 correlated series), about 3,300 usable days each and no verified observed series. The check is in `evaluation.lstm_eligibility`.

## 4. Leakage audit

* One gate (`dataset.known_value`) refuses any day on or after the issue date; tests wreck every value dated on or after the issue date and confirm the features do not change.
* The target is the only value from after the issue date, and only as a label.
* Splits are by target date; rows straddling a boundary are dropped, never reassigned. No random splits.
* ERA5 for days after D-1 is never read. GFS forecasts are not used because no vintages exist; ERA5 is **not** substituted for them.
* GloFAS forecast rows (`is_forecast=true`) are excluded from the extraction.
* Possible remaining leak: GloFAS reanalysis values for the most recent weeks can be later revised ("intermediate" then "consolidated"). Not measurable here.

## 5. What is missing for a real water-level forecast (priority order)

1. Official BWDB/FFWC station IDs and verified coordinates (FFWC API registration or a BWDB data request).
2. Historical daily or hourly water levels for those stations, with the vertical datum, for at least several monsoon seasons.
3. Danger levels tied to the verified stations.
4. A saved, dated copy of every FFWC table from today on (the saver script exists; run daily it would build a series, slowly).
5. Archived operational rainfall forecasts as issued (GFS/ECMWF vintages), or a daily archive started now.
6. Upstream gauge observations (India CWC: Farakka, Hardinge inflow, Teesta, Barak).
7. A validated station-to-reach association (official coordinates plus human review).
8. Observed discharge or a rating curve, if discharge is ever to be converted to stage.
