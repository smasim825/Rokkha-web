# Rokkha / Climate Shield — Full API Documentation

> **Platform:** Rokkha Climate Intelligence (AI Builders Congress — Climate Shield)  
> **Backend Framework:** FastAPI (Python 3.12) with MongoDB Atlas & XGBoost  
> **Backend Base URL (Local):** `http://localhost:8000/api/v1`  
> **Interactive Swagger UI:** `http://localhost:8000/docs`  
> **OpenAPI JSON Spec:** `http://localhost:8000/openapi.json`  

---

## 1. Global Specifications & Rules

| Rule | Specification |
|---|---|
| **Coordinate Order** | GeoJSON standard: `[longitude, latitude]`. Example: Dhaka is `[90.40, 23.75]`. *(Note: Leaflet uses `[lat, lng]` — swap before plotting).* |
| **Geometry Representation** | RFC 7946 GeoJSON format: `{"type": "Point", "coordinates": [lng, lat]}`. Supported: `Point`, `MultiPoint`, `LineString`, `Polygon`, `MultiPolygon`. |
| **Units** | Distances in **metres** (`*_meters`) and km (`*_kilometers`); areas in **km²**; monetary value in **BDT (Taka)**; shares / ratios are **0.0 to 1.0** (0.82 = 82%). |
| **Timestamps** | ISO 8601 UTC format: `YYYY-MM-DDTHH:MM:SS.mmmmmmZ`. Dates are `YYYY-MM-DD`. |
| **Null Values** | Explicit `null` indicates missing or unobserved data — **never treat `null` as 0 or safe**. |
| **Probability Display Rule** | If model probability exceeds `0.95` (95%), display as **"more than 95%"** (the model's top probabilities are overconfident). |
| **Data Honesty & Attribution** | All satellite observations and hazard feeds require visible attribution to Copernicus GFM, GloFAS, ECMWF ERA5, NOAA GFS, and UNOSAT. |

---

## 2. API Endpoints by Module

```
├── Health & Diagnostics
│   ├── GET  /api/v1/health
│   └── GET  /api/v1/health/database
├── Flood Predictions & Alerts
│   ├── GET  /api/v1/predictions/model
│   ├── GET  /api/v1/predictions/model/review
│   ├── POST /api/v1/predictions
│   ├── GET  /api/v1/predictions?target_date=YYYY-MM-DD
│   ├── GET  /api/v1/alerts?target_date=YYYY-MM-DD&min_level=watch|alert
│   ├── GET  /api/v1/alerts/history?target_date=YYYY-MM-DD
│   └── GET  /api/v1/alerts/latest
├── River links
│   ├── GET  /api/v1/geospatial/river-links
│   ├── GET  /api/v1/geospatial/river-links/{pcode}
│   ├── GET  /api/v1/geospatial/spatial-evidence
│   └── GET  /api/v1/geospatial/spatial-evidence/{pcode}
├── Geospatial & Flood Intelligence
│   ├── GET  /api/v1/geospatial/flood/events
│   ├── GET  /api/v1/geospatial/flood/districts
│   ├── GET  /api/v1/geospatial/flood/districts/{pcode}
│   ├── GET  /api/v1/geospatial/flood/districts/{pcode}/satellite-observations
│   ├── POST /api/v1/geospatial/flood/check
│   ├── GET  /api/v1/geospatial/boundaries
│   ├── POST /api/v1/geospatial/boundaries/locate
│   ├── GET  /api/v1/geospatial/waterways
│   └── POST /api/v1/geospatial/waterways/nearest
├── Assets & Flood Exposure Management
│   ├── POST /api/v1/assets
│   ├── GET  /api/v1/assets
│   ├── GET  /api/v1/assets/{asset_id}
│   ├── PATCH /api/v1/assets/{asset_id}
│   ├── DELETE /api/v1/assets/{asset_id}
│   ├── GET  /api/v1/assets/near
│   ├── POST /api/v1/assets/within
│   ├── GET  /api/v1/assets/exposure
│   └── GET  /api/v1/assets/{asset_id}/exposure
├── Environmental Ingestion & Telemetry
│   ├── GET  /api/v1/ingestion/sites
│   ├── GET  /api/v1/ingestion/rain
│   ├── GET  /api/v1/ingestion/rain-recent
│   ├── GET  /api/v1/ingestion/river
│   ├── GET  /api/v1/ingestion/rain-forecast
│   ├── GET  /api/v1/ingestion/usage
│   └── POST /api/v1/ingestion/runs
└── Weather Observations (Manual Entry)
    ├── POST /api/v1/weather/observations
    ├── GET  /api/v1/weather/observations
    └── GET  /api/v1/weather/observations/{record_id}
```

---

## 3. Detailed Endpoint Reference

### 3.1. System Health

#### `GET /api/v1/health`
Returns system service operational state.
- **Response (200 OK):**
```json
{
  "status": "healthy"
}
```

#### `GET /api/v1/health/database`
Pings MongoDB Atlas connection.
- **Response (200 OK):**
```json
{
  "database": "MongoDB",
  "status": "connected"
}
```
- **Error (503 Service Unavailable):** Database unreachable.

---

### 3.2. Flood Predictions & Alerts

#### `GET /api/v1/predictions/model`
Metadata and verification metrics of the trained XGBoost flood forecasting model.
- **Response (200 OK):**
```json
{
  "status": "ready",
  "message": "A trained model is loaded.",
  "model": {
    "model_version": "2026.11.12-xgboost-v1",
    "feature_names": ["rain_1d", "rain_3d", "river_log_discharge", "..."],
    "test_results": {
      "alert_precision": 0.60,
      "alert_recall": 0.40,
      "watch_recall": 0.60
    }
  }
}
```

#### `GET /api/v1/predictions`
Retrieve daily flood predictions for all 64 districts for a specific date.
- **Query Parameters:**
  - `target_date` (string, required): Format `YYYY-MM-DD`. Valid benchmark dates: `2022-06-18`, `2024-08-22`, `2023-04-10`.
- **Response (200 OK):**
```json
{
  "target_date": "2022-06-18",
  "model_version": "2026.11.12-xgboost-v1",
  "count": 64,
  "predictions": [
    {
      "pcode": "BD6090",
      "name": "Sunamganj",
      "division": "Sylhet",
      "target_date": "2022-06-18",
      "status": "predicted",
      "probability": 0.83,
      "alert_level": "alert",
      "reason": null,
      "features": {
        "rain_1d": 104.1,
        "rain_3d": 262.0,
        "river_log_discharge": 3.42,
        "hazard_share_10yr": 0.62,
        "last_flooded_share": 0.1797
      },
      "data_through": "2022-06-17",
      "model_version": "2026.11.12-xgboost-v1",
      "issued_at": "2026-11-12T03:00:00Z"
    }
  ]
}
```
- **Error (404 Not Found):** `{"detail": "No predictions stored for that day. Create them with POST /api/v1/predictions."}`

#### `GET /api/v1/predictions/model/review`
The second-look evaluation of the serving model (AI Performance → Limitations, `ModelSecondLook`; the Warnings page reads `today_in_validated_season`). 404 when no review exists; the UI then shows nothing rather than a claim.
Fields: `model_version`, `applies_to_current_model` (false → the card warns the numbers are out of date), `validated_months` (`[4..11]`), `today`, `today_in_validated_season`, `reproduction`, `threshold_audit` (`validation_2022`, `test_2023_2024`, `check_2025`, each `{watch, alert}` with `floods_caught/missed`, `false_alarms`, `precision`, `recall`, `f1`), `edge_over_persistence` (`mean_difference`, `ci95`, `share_of_resamples_model_ahead`), `month_sensitivity`, `leave_one_division_out`, `candidates[]` (`validation_pr_auc`, `test_pr_auc`, `check_2025_pr_auc`), `protocol`, `decision`.
`experimental_candidate` (Milestone 03, `null` if not built): a model **without satellite persistence**, never used for forecasts or alerts. Fields: `status` (`experimental`), `applies_to_current_model`, `production_model_sha256`, `protocol_sha256`, `candidate` (`sha256`, `features`, `settings`, `rounds`, `option`), `removed_features`, `feature_families_gain_share`, `eligible_rows`, `periods.{validation_2022|test_2023_2024|check_2025}.models["A production (delivered)"|"B candidate (no satellite persistence)"|"C rain-only"|"D persistence"|"E climatology"]` (`pr_auc`, `roc_auc`, `brier`, `watch_cutoff`, `at_watch`, `pr_auc_district_bootstrap_vs_A`, `subsets` clear/borderline/onset/continuing/first_seen/near-miss; A and B also `pr_curve`, `ece_10_bins`, `by_division`), `calibration`, `leave_one_division_out`, `seeds`, `criteria` (four, each `pass`), `qualifies`, `onset_complement`, `missed_flood_overlap`, `matched_false_alarm_check` (post-hoc), `selection`, `tier2`, `decision`. Shown by `components/intelligence/ExperimentalCandidate.tsx` inside `ModelSecondLook` (English and Bangla, dashed border and "Experimental" badge).
`lead_time_research` (Milestone 04, `null` if not built): research only. Fields: `status`, `applies_to_current_model`, `production_model_sha256`, `protocol_sha256`, `candidate` (`lead_days`, `sha256`, `features`), `primary_lead_days` (3), `eligible_rows`, `leads["1"|"3"|"5"|"7"]` = `{periods.{validation_2022|test_2023_2024|check_2025}: {floods, new_since_issue, visible_at_issue, models["L candidate"|"A production reused"|"D persistence"|"E climatology"|"A0 same-day reference (not a forecast)"]: {pr_auc, brier, caught, false_alarms, new_since_issue_caught}}, best_baseline_2022, matched_false_alarm_rate_2022, criteria{1_skill..4_spatial: bool}, meets_all_criteria, skill_ci95_2022}`, `qualifies`, `decision`. Counts are at the same 2022 false-alarm rate for every method. Shown by `components/intelligence/LeadTimeResearch.tsx` after the M03 panel.

`forecast_rain_research` (Milestone 05, `null` if not built): research only, exploratory. Fields: `status` ("research"), `classification`, `applies_to_current_model`, `production_model_sha256`, `protocol_sha256`, `archive` (`model`, `forecast_values_loaded`, `offsets_days`, `initialisation_time_available` (false), `operational_backtest_possible` (false)), `forecast_quality[offset]` = `{correlation, mean_absolute_error_mm, bias_mm}` against ERA5 daily rain, `primary_lead_days` (3), `lead_7` (why it cannot be tested), `leads["1"|"3"|"5"]` = `{coverage[year], evidence[year], test_2025, test_2024}` where each test side is `{rows, floods, new_since_issue, models["L"|"A"|"D"|"B0"|"B1"|"C_fc"|"ceiling_not_a_forecast"]: {pr_auc, brier, ece, caught, missed, false_alarms, new_since_issue_caught}, skill_gain_ci95, recall_gain_ci95}` (`test_2025` = fit 2024; `test_2024` = fit 2025), `criteria{1_skill..4_replication: bool}`, `outcome` ("A"|"B"|"C"|"D"), `decision`, `limitations[]`. `ceiling_not_a_forecast` uses observed rain and is a diagnostic only. Shown by `components/intelligence/ForecastRainResearch.tsx` after the M04 panel; absent when `null`, an unavailable message when `leads` is empty.

#### `GET /api/v1/alerts/latest`
No parameters → `{latest_stored_day, latest_day_with_alerts}` (ISO dates, or `null`). `latest_day_with_alerts` is the newest stored day with a `watch` or `alert` level. Read-only. Used by the Current warnings page: an empty day shows a `latest-alert-day` button ("Show the latest day with real warnings (date)") that opens that day (`services/alerts.ts` `getLatestDays`).

#### `GET /api/v1/alerts/history`
`?target_date=YYYY-MM-DD` → `{target_date, predictions_stored, issued_at, count, events[]}`; each event has `pcode`, `name`, `change` (`created|escalated|de_escalated|resolved`), `from_level`, `to_level`, `probability`, `model_version` and `at`. Events are ordered by time then district. `predictions_stored:false` means no forecast exists for that day; `count:0` with `true` means nothing changed since it was first issued. Shown on the Alerts page under "How these alerts changed".

#### `GET /api/v1/alerts` — day facts (added)
Besides `alerts[]`: `issued_at`, `data_through`, and `day` = `{in_tested_season, expired, reasons[], valid_from, valid_until}`. A 404 means no forecast is stored for that day. The Alerts page (`StoredAlerts.tsx`, `services/alerts.ts`) never falls back to the simulated scenario: 404 shows "No forecast is stored", an error shows "could not be loaded". The simulated week is a separate, labelled tab (`?source=scenario`).

#### `GET /api/v1/geospatial/river-links` and `/{pcode}`
Credibility of each district's river link. District row: `pcode`, `name`, `class` (`verified_local|verified_catchment|nearby_unverified|not_local|unavailable`), `direction` (upstream/downstream, catchment only), `reasons[]`, `site_id`, `site_name`, `distance_km`, `inside_district`, `match_status`, `network_relation`, `reach_in_district`, `subbasin_overlaps_district`. List response adds `counts`, `classes`, `meaning`, `limits`, `note`; 404 if the assessment was not built. Used by the district details panel (`DistrictIntelPanel`, river row): only `verified_local` is shown as the district's own river, everything else as regional context, with the distance.

Milestone 06 added fields to each district row (additive; nothing was removed): `river_path_km` (distance along the river between the river point and the district's reach, null when not connected), `subbasin_overlap_share` (0-1), `evidence_strength` (`strong|moderate|weak|none`, a review aid with a declared rule, returned at top level as `catchment.strength_rule`), `has_better_evidenced_alternative`. The list adds a `catchment` overview; `/{pcode}` adds `catchment` and `strength_rule`. Classes were not changed.

#### `GET /api/v1/geospatial/spatial-evidence` and `/{pcode}` (Milestone 06)
One honest record per district of how its river, rain and ground evidence is tied to the place. The list has 64 compact rows (`pcode`, `name`, `division`, `link_class`, `evidence_strength`, `river_path_km`, `straight_distance_km`, `has_better_alternative`, `rain_cells`, `rain_point_cell_share`, `elevation_median_m`, `share_at_or_below_5m`, `ever_flooded_share`; blocks not built are `null`, never 0) plus national summaries `river`, `rain`, `terrain`, `gauge`, and `evidence_kinds`, `provenance`. `/{pcode}` returns four blocks, each with `kind` and `status` (`available|unavailable`, with `reason` when unavailable); 404 for an unknown code:
- `river`: `kind` is `local_river_evidence` only for `verified_local`, otherwise `regional_river_context`; `data_kind` is always `modelled_river_discharge` and `is_physical_gauge` is always `false`. Also `link_class`, `direction`, `river_site`, `straight_distance_km`, `river_path_km`, `network_relation`, `subbasin_overlap_share`, `evidence_strength`, `connected_points[]`, `expert_review[]` (what a hydrologist must still confirm) and `better_evidenced_alternative` (**advisory only: the forecast does not use it**).
- `gauge`: always `unavailable`. FFWC stations are known by name but not by coordinates, so none can be placed in, upstream of or downstream of a district; Rokkha does not guess a location.
- `rain`: `method: single_point_era5_cell`, `point_cell_share_of_area`, `cells_covering_district`, and `measured` (agreement with the district's area-weighted ERA5 mean over one monsoon season: correlation, MAE, heavy-day agreement). Descriptive; the forecast input is unchanged.
- `terrain`: `kind: static_susceptibility`. Height (Copernicus DEM GLO-90, several metres of error), height relative to the 5 km surroundings, distance to rivers, share seen flooded in 10 past satellite analyses (a place never observed is unknown, not dry), modelled JRC hazard shares, permanent water. Static: never a current flood.
The frontend shows these on Intelligence > Geography (`GeographyEvidence`) and inside every alert's evidence panel (`SpatialFacts`). A failed read is `null` in `services/spatialEvidence.ts` and shown as "could not be loaded", never as "no data".

#### Check Safety page (`/safety`, Milestone 07)
No new endpoint: the page reads `GET /api/v1/evidence/districts/{pcode}?target_date=` (the same record as the Alerts page) and derives one result in `lib/safetyResult.ts`. Query parameters of the page: `district` (pcode) and `date` (YYYY-MM-DD, default today in Bangladesh time). `GET /alerts` now orders alerts by level (`alert` before `watch`), then probability, then district name.

#### `GET /api/v1/alerts`
Retrieve early warning alerts for districts exceeding warning thresholds, along with real registered critical assets at risk.
- **Query Parameters:**
  - `target_date` (string, required): `YYYY-MM-DD`
  - `min_level` (string, optional, default `"watch"`): `"watch"` (returns watches and alerts) or `"alert"` (returns only severe alerts).
- **Response (200 OK):**
```json
{
  "target_date": "2022-06-18",
  "model_version": "2026.11.12-xgboost-v1",
  "count": 7,
  "publishable_count": 7,
  "validated_months": [4, 5, 6, 7, 8, 9, 10, 11],
  "alerts": [
    {
      "alert_id": "BD6090|2022-06-18",
      "source": "rokkha_model",
      "official": false,
      "lifecycle": {"status": "active", "publishable": true, "reasons": [], "caveats": [], "valid_from": "2022-06-17T18:00:00Z", "valid_until": "2022-06-18T18:00:00Z"},
      "level": "alert",
      "district": {
        "pcode": "BD6090",
        "name": "Sunamganj",
        "division": "Sylhet"
      },
      "target_date": "2022-06-18",
      "probability": 0.83,
      "message": "Flood alert for Sunamganj district on 2022-06-18: the model estimates a 83% probability of satellite-observable flooding. 3 registered assets in this district.",
      "assets_at_risk": {
        "total": {
          "assets": 3,
          "occupancy": 1400,
          "replacement_value_bdt": 450000000
        },
        "with_observed_flooding": {
          "assets": 2,
          "occupancy": 1100,
          "replacement_value_bdt": 350000000
        },
        "with_modelled_hazard_10yr": {
          "assets": 2,
          "occupancy": 1100,
          "replacement_value_bdt": 350000000
        },
        "assets": [
          {
            "asset_id": "b8f21e54-...",
            "name": "Sunamganj Haor Shelter",
            "asset_type": "flood_shelter",
            "criticality": "high",
            "occupancy": 600,
            "flags": {
              "observed_flooding": true,
              "modelled_hazard_10yr": true,
              "modelled_hazard_100yr": true
            }
          }
        ]
      },
      "issued_at": "2026-11-12T03:00:00Z",
      "model_version": "2026.11.12-xgboost-v1"
    }
  ]
}
```

---

### 3.3. Geospatial & Flood Observations

#### `GET /api/v1/geospatial/flood/districts`
Ranking of all 64 districts in Bangladesh by historical flood event frequency.
- **Query Parameters:**
  - `limit` (integer, optional): Maximum records to return.
  - `division` (string, optional): Filter by administrative division.
- **Response (200 OK):**
```json
{
  "count": 64,
  "districts": [
    {
      "rank": 1,
      "pcode": "BD6090",
      "name": "Sunamganj",
      "division": "Sylhet",
      "events_observed": 6,
      "events_flooded": 6,
      "max_flooded_share": 0.818
    }
  ]
}
```

#### `GET /api/v1/geospatial/flood/districts/{pcode}/satellite-observations`
Copernicus Sentinel-1 SAR satellite pass observation timeline (2016 to present).
- **Path Parameters:**
  - `pcode` (string, required): District P-Code (e.g. `BD6090`).
- **Query Parameters:**
  - `start_date` (string, optional): `YYYY-MM-DD`
  - `end_date` (string, optional): `YYYY-MM-DD`
  - `min_observed_share` (float, optional, default `0.5`): Minimum district visibility.
- **Response (200 OK):**
```json
{
  "pcode": "BD6090",
  "name": "Sunamganj",
  "count": 48,
  "observations": [
    {
      "date": "2022-05-23",
      "observed_share": 0.9051,
      "flooded_share": 0.5859,
      "advisory_share": 0.8369,
      "flooded": true
    }
  ]
}
```
*Note: 8 districts (Bandarban, Rangamati, Khagrachhari, Chattogram, Cox's Bazar, Gazipur, Bagerhat, Khulna) return `count: 0` because radar cannot penetrate steep terrain, forests, or dense urban land cover.*

#### `POST /api/v1/geospatial/flood/check`
Checks historical flood occurrences and modelled return-period hazards at any arbitrary GPS coordinate.
- **Request Body:**
```json
{
  "point": {
    "type": "Point",
    "coordinates": [91.1428, 24.8474]
  }
}
```
- **Response (200 OK):**
```json
{
  "district": {
    "pcode": "BD6090",
    "name": "Sunamganj",
    "division": "Sylhet",
    "flood_rank": 1
  },
  "cell": {
    "observed": {
      "times_observed": 7,
      "times_flooded": 7,
      "flooded_event_ids": ["2016-07-monsoon", "2022-06-monsoon"],
      "last_flooded_event_id": "2022-06-monsoon"
    },
    "hazard": [
      {
        "return_period_years": 10,
        "depth_class": 2,
        "depth_label": "1 to 3 m"
      },
      {
        "return_period_years": 100,
        "depth_class": 2,
        "depth_label": "1 to 3 m"
      }
    ],
    "permanent_water": false
  }
}
```

---

### 3.4. Assets & Exposure Management

#### `POST /api/v1/assets`
Register a critical infrastructure asset. The backend automatically determines the district via point-in-polygon.
- **Request Body:**
```json
{
  "name": "Sylhet Central Disaster Relief Shelter",
  "asset_type": "flood_shelter",
  "location": {
    "type": "Point",
    "coordinates": [91.8712, 24.8949]
  },
  "criticality": "critical",
  "occupancy": 1500,
  "replacement_value_bdt": 45000000,
  "owner": "Ministry of Disaster Management",
  "address": "Kotwali, Sylhet"
}
```
- **Response (201 Created):** Returns created asset with UUID `id`, `created_at`, `updated_at`, and assigned `district`.
- **Validation:** Points outside Bangladesh return `422 Unprocessable Entity`.

#### `GET /api/v1/assets/near`
Spatial radius search for assets near a coordinate, sorted nearest first.
- **Query Parameters:**
  - `lng` (float, required): Longitude
  - `lat` (float, required): Latitude
  - `max_distance_m` (float, required): Search radius in metres (1 to 200,000 m).
  - `asset_type` (string, optional): e.g. `hospital`, `flood_shelter`.
- **Response (200 OK):**
```json
{
  "count": 2,
  "max_distance_meters": 5000,
  "total_occupancy": 2100,
  "total_replacement_value_bdt": 85000000,
  "results": [
    {
      "asset": { "id": "...", "name": "...", "location": { "type": "Point", "coordinates": [...] } },
      "distance_meters": 1240.5,
      "distance_kilometers": 1.24
    }
  ]
}
```

#### `GET /api/v1/assets/exposure`
Aggregated exposure report for all registered assets across Bangladesh or filtered by district.
- **Query Parameters:**
  - `district_pcode` (string, optional): e.g. `BD6090`
  - `asset_type` (string, optional)
- **Response (200 OK):**
```json
{
  "summary": {
    "total": { "assets": 12, "occupancy": 9400, "replacement_value_bdt": 31000000000 },
    "with_observed_flooding": { "assets": 4, "occupancy": 3200, "replacement_value_bdt": 1200000000 },
    "with_modelled_hazard_10yr": { "assets": 5, "occupancy": 4100, "replacement_value_bdt": 1800000000 },
    "with_modelled_hazard_100yr": { "assets": 7, "occupancy": 5800, "replacement_value_bdt": 2400000000 }
  },
  "assets": [...]
}
```

---

### 3.5. Environmental Ingestion & Telemetry

#### `GET /api/v1/ingestion/rain`
Historical ERA5 daily precipitation telemetry for a monitoring site.
- **Query Parameters:**
  - `site_id` (string, required): e.g. `district-BD6090` (Sunamganj) or `district-BD3026` (Dhaka).
  - `start_date` (string, optional): `YYYY-MM-DD`
  - `end_date` (string, optional): `YYYY-MM-DD`

#### `GET /api/v1/ingestion/river`
Daily river discharge telemetry from Copernicus GloFAS.
- **Query Parameters:**
  - `site_id` (string, required): River site identifier (e.g. `surma-sunamganj`, `meghna-bhairab`, `jamuna-bahadurabad`).
  - `start_date`, `end_date` (optional): `YYYY-MM-DD`

#### `GET /api/v1/ingestion/rain-forecast`
Next 7-day hourly precipitation forecast from NOAA GFS.
- **Query Parameters:**
  - `site_id` (string, required): e.g. `district-BD6090`.

#### `GET /api/v1/ingestion/freshness` (added)
Per-source currency and completeness: `{generated_at, processing_version, readiness, sources[]}`. Each source (`era5_rain`, `gfs_recent_rain`, `glofas_river`, `gfs_rain_forecast`, `sentinel1_flood_passes`, `jrc_flood_hazard`) has `status` (`fresh|stale|missing|static`), `latest_observation`, `age_days`, `last_successful_ingestion`, `last_error`, `coverage` (`values_expected`, `values_stored`, `ratio`, `missing_periods[]`), `validation` (`flagged_in_window`, `quarantined_in_window`), `suitable_for_forecasting` and `suitability_reason`. `readiness` = `{target_date, rain_stored_through, can_forecast, problems[], reduced_inputs[], summary}`. `missing` means nothing is stored: never zero.
Ingestion run documents (`/ingestion/runs`) gain `validation: {accepted, flagged, rejected, sites_rejected}` (null on older runs). Stored daily values gain `data_class`, `processing_version`, `validation{status,flags}`.

#### `GET /api/v1/evidence/districts` and `/{pcode}` (added)
`/evidence/districts` → `{count, districts[{pcode,name,division,forecast_supported}]}`. `/evidence/districts/{pcode}?target_date=YYYY-MM-DD` → `{district, target_date, generated_at, forecast, alert, evidence[], missing[], data_trust, limitations, source}`.
- `forecast`: `status` (`available|unavailable|unsupported|inputs_missing`), `prediction_id` (`pcode|date`, same as the Alerts `alert_id`), `level` (`none|watch|alert|null`), `probability`, `model_version`, `issued_at`, `data_through`, `input_quality`, `message`. `unavailable` is **not** low risk.
- `alert`: `status` (`active|withheld|expired|none|unavailable`), `alert_id`, `level`, `lifecycle` (same object as `/alerts`), `day`, `history[]` (that district's change events).
- `evidence[]` items: `id` (`rain|river|satellite|hazard|rain_forecast`), `kind` (`observed_model|modelled|observed|historical_hazard|forecast`), `status` (`available|stale|missing|static|unknown`), `source`, `observed_at`, `relevance`, `freshness`, `facts`, `limitations` (English), `technical` (`data_class`, `used_in_forecast`, river `link`).
- `data_trust.readiness` describes the data stored **today**, not the forecast day (the panel says so for other days).
Used by `components/evidence/DistrictEvidence.tsx` (`services/evidence.ts`, wording in `lib/evidenceText.ts`): mounted as "Evidence behind this alert" on each stored-alert card and in "Check any district" on the Alerts page.
`GET /predictions` documents gain `input_quality` (`rain`, `river`, `satellite`, `notes[]`); `GET /predictions/model/review` gains `missed_floods`.

---

### 3.6. Accounts and "My Place" report (added 13 Nov 2026)

Implemented in `src/services/auth.ts`; full shapes in `Backend/docs/FRONTEND_API_GUIDE.md`, section 3 H.

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/auth/register` | `{"name", "email", "password"}` → login token + user (409 if the email exists) |
| `POST` | `/auth/login` | `{"email", "password"}` → login token + user (401 wrong, 429 after 5 wrong tries) |
| `POST` | `/auth/logout` | end this login |
| `GET` / `DELETE` | `/auth/me` | read / delete the account |
| `PUT` / `DELETE` | `/auth/me/location` | save / remove the user's place (GeoJSON Point inside Bangladesh) |
| `GET` | `/auth/me/report?target_date=` | district forecast, flood history of the exact spot, registered places within 25 km |

All except register and login need `Authorization: Bearer <token>`.

### 3.6b. Map data (added 13 Nov 2026)

| Method | Path | Used for |
|---|---|---|
| `GET` | `/geospatial/flood/satellite-observations/latest?date=&max_age_days=` | The map's "Observed by satellite" view: newest pass of every district on or before the day |
| `GET` | `/assets` | Markers of registered places (no saved sample: none shown without the backend) |
| `GET` | `/ingestion/sites?kind=river` | Markers of the 9 river stations |

`POST /geospatial/flood/check` returns the cell's fields directly (`cell.times_flooded`, `cell.times_observed`,
`cell.hazard[]`), and the district's place as `district.rank`. `hazard[].depth_label` is `null` outside the
modelled flood area. Depth labels are `"< 1 m"`, `"1 to 3 m"`, `"3 to 10 m"`, `"> 10 m"`.

The map has two views that are never blended: **Model forecast** (alert / watch colours with the probability
written on the district) and **Observed by satellite** (share of the district under unusual water). A day
without a forecast is drawn grey, not in the "no alert" colour.

### 3.6d. M07.6: demo boundary, one request per team, information mode

- `POST /sos/{id}/accept|progress|release|support-request|support` answer **403** to a one-click demo account
  (`detail`: "Demo accounts cannot act on real help requests. Try the simulated requests in the Command centre.";
  the demo moderator keeps its old message). No screen calls these for a demo account; the console uses `/ops`.
- `GET /sos` and `GET /ops/state` give a demo account no `contact_name`, `contact_phone`, `note`, `ai_summary` or
  `message_to_sender` for real requests (`contact_hidden: true`). Screens already treat these as optional.
- A second accept by a team that already holds an active request answers **409** with a sentence to show as is.
- **Information mode strip** (`components/rk/ModeBar.tsx`, under the site header on every page but login): shown
  only while `/scenario` says `simulated` (or the saved sample is in use). It names the mode and what the current
  page shows: Home and Flood Map `simulated`, Check your safety `real`, Alerts `split` (opens on real
  stored forecasts; the "Simulated scenario" tab is the demonstration), Rescue `rescue`. Test ids `mode-bar`
  (`data-mode`, `data-scope`) and `mode-bar-page`. The mode comes from the server, so reloads and page changes
  keep it.
- Flood Map area card: in simulated mode it says the level is part of the demonstration week, gives no advice,
  and links to `/safety?district=…` (`map-safety-simulated`).
- Demo moderator counts: `demo-counts-label` ("Simulated demo data") on the side and top number panels, whose
  accessible name becomes "Simulated demo numbers"; district hover and focus bar add "(simulated demo)".
- Header: below 1536 px, "Rain & rivers" and "AI performance" move into "More" (the row overflowed by up to
  90 px and covered the language button). `/rescue` has one h1, "Rescue panel".
- The district report map uses the shared `/geo/districts.json` (288 KB, cached with the Flood Map) instead of a
  bundled 968 KB copy.

### 3.6f. Flood map restyle (frontend only; no API, data-source or date-logic change)

- Full-width MapLibre map under the header. Basemap: OSM at `raster-saturation -1` (pale grey); neighbours stay faintly
  visible (translucent mask); light-blue rivers on by default (`rivers.json`, main rivers thicker, `rivers-minor.json`
  from zoom 6.8); navy national border; faint district and upazila lines. `MAX_BOUNDS` widened; "fit Bangladesh" uses
  padding for the panels on desktop (`mapPadding`).
- One pin per district (`.rk-pin`, HTML markers, forecast layer only) coloured by level; Danger larger with "!". Names are
  collision-culled, Danger first.
- Desktop (≥1024 px): left icon bar (Summary, Map layers, Divisions, Reset) opening one drawer (`<aside aria-label="Map
  details">`; it opens by itself when a place, point, river or station is chosen); top-left card (headline "N districts
  are in danger today", "It could reach M by <weekday>", search, locate, quick-location chips, Danger list, "View all 64
  districts"); bottom-left legend with counts and `THRESHOLDS` (38 % / 18 %); top-right "Danger districts by day" with
  Play, since-yesterday line and one bar per day; bottom-right Rokkha Bot, scale, zoom, fullscreen (fullscreen now keeps
  the panels). All numbers come from the scenario week; nothing is typed in.
- Removed from the status panel only: the donut, the three stat tiles, the duplicate count chips and the "Highest risk
  districts" list. Everything else moved (see the feature table in the final report).
- Rokkha Bot: quick questions "Who is in danger today?", "When is the peak?", "What should I do?" are answered from the
  map's own day data and fixed official-style guidance (999, 1090); no model call. Other questions still go to the
  FFWC report Q&A.
- Phone (<1024 px): a status card above the map (`phone-status`): focus district (chosen, checked point, or highest
  chance), level word in both languages, chance, "Do this now" checklist (`ACTIONS`), nearest shelter, Get help now,
  See the map, Ask Rokkha Bot, 999 / 1090 footer.
- The map's mode bar is one line: "Demonstration mode … Not an official warning. Emergency 999 · Flood warnings 1090".

### 3.6e. M08: page layout changes (frontend only, plus `GET /alerts/latest`)

- Alerts (`/alerts`, formerly "Current warnings"): one h1 "Alerts", tabs "Real forecasts" / "Simulated scenario". The real
  tab's heading is "Real stored forecasts" (h2), the scenario's "Simulated week (demonstration)" (h2). An empty
  real day links to the latest real day with warnings (`latest-alert-day`) as well as to the scenario.
- AI performance (`/intelligence`): opens with "How well it works" (`components/intelligence/PerformanceSummary.tsx`):
  PR-AUC bars for the model, "same as the last satellite pass" and "usual flood rate", for 2023–2024 and the 2025
  check; "Weak at new floods" (`ai-onset`) from `test_results.onset_days.model`; what PR-AUC means; production vs
  research. All numbers come from `GET /predictions/model` and the 2025 check file; nothing is typed in. The live
  sources table moved out: a link opens `/hydro?section=sources` (Rain and rivers now honours `?section=`).
- Check your safety: the result card has an icon per result kind (`cs-kind-icon`), always next to the words.
- Rescue, one-click demo rescuer: a note (`demo-rescuer-note`) says orders come from the demo moderator, real
  requests show only as anonymous pins and cannot be changed, and how to try the moderator view.

### 3.6c. Rescue requests, roles and admin (added 13 Nov 2026)

Implemented in `src/services/rescue.ts`; full shapes in `Backend/docs/FRONTEND_API_GUIDE.md`, sections 3 I and 3 J.

| Method | Path | Who | Used by |
|---|---|---|---|
| `POST` | `/sos` | anyone | `SosCenter` (the red SOS button on every page). Sends `quick_answers` (the five Yes / No / Not sure questions, only those answered) beside `serious_injury`; an older server ignores the field |
| `GET` | `/sos/status/{client_id}` | the sender | `SosCenter`, every 20 seconds while a request is open |
| `POST` | `/sos/status/{client_id}/cancel` | the sender | "I no longer need help" |
| `GET` | `/sos?status=&mine=` | rescuer, admin | the rescue workspace (`/rescue`): the shared board, refreshed every 30 seconds |
| `GET` | `/ops/state` | rescuer, admin | Each real person also carries `quick_answers` (the sender's own answers) and `ai_summary` (`status`, `text`, `ai_generated`; a reading aid that never changes priority or assignment), shown by `RequestAnswers` in the selection card. Both are null for older requests |
| `GET` | `/ingestion/coverage` | anyone | Hydro → Sources: per-dataset first / last stored day, days stored and missing periods (`CoverageList`). Older servers answer 404 and the page falls back to per-district counts |
| `POST` | `/sos/{id}/accept`, `/progress`, `/release`, `/support-request`, `/support` | a rescuer in a team | the buttons in `RescuePanel` (since 18 Nov 2026; replaces `PATCH /sos/{id}`). A 409 shows the server's message and reloads the board |
| `GET` | `/admin/users`, `PATCH` `/admin/users/{id}/role`, `PATCH` `/admin/users/{id}/team` | admin | `AdminPanel` (`/admin`) |
| `GET` / `POST` | `/admin/teams` | admin | `AdminPanel`: list and create rescue teams |
| `POST` / `DELETE` | `/assets`, `/assets/{id}` | admin (on the hosted backend) | `AdminPanel` |

Rules the SOS screen follows:

- A request is saved in `localStorage` (`rokkha_sos_queue`) **before** it is sent, with a random `client_id`
  that never changes. A retry sends exactly the same request, so the server never stores it twice.
- The screen says "Saved on this phone. NOT sent yet" until the server has answered, and offers a 999 call and
  an SMS with the location. It never says help is coming; it shows the status the rescuers set.
- `user.role` decides which menu entries appear (`rescue`, `admin`). The backend checks the role on every call.
- Map markers for registered places are loaded for the selected district only (`/assets?district_pcode=`):
  the whole country is about 3,200 places, most of them from OpenStreetMap (`source: "OpenStreetMap"`).

### 3.7. Saved sample rules (added 13 Nov 2026)

- When the backend cannot be reached, functions in `src/services/api.ts` use the files in `src/data` and call
  `markSample()`; the yellow `DataSourceBanner` then tells the user the data is a saved sample, not live.
- The sample is rebuilt only by `python scripts/build_snapshot.py` (backend running). Never edit those JSON
  files by hand and never add made-up values to a fallback.
- A day without a forecast returns an empty list and the page says "No forecast for this day". Another day's
  predictions are never shown in its place.
- Accounts have no sample: without the backend, login reports that the server could not be reached.

---

## 4. Current Backend Non-Existent Features

The following features **do NOT exist in the backend today**. The frontend must NOT simulate or fabricate responses for them without clear disclaimer indicators:

1. **Account recovery:** no password reset, no email check.
2. **Rescue teams and missions:** Requests for help and their status exist (3.6c); teams, boats and routes do not.
3. **Automated Notification Subscriptions:** No email, SMS, or push webhook notification engines.
4. **Official Warning Authority:** The backend produces ML probability estimates; official disaster warnings must reference FFWC / BWDB.


### 3.6g Rescue room, Alerts week view, map layers and real-data map colours

- **Rescue room** (`/rescue`, desktop): header with Requests / Districts / Teams / SOS tabs, a three-step guide, a request queue, the map with team cards, and a dispatch panel (`components/rescue/panels/RescueRoom.tsx`). Same endpoints as before.
- **Alerts** (`/alerts`): in demonstration mode the page opens on the week view (`components/warnings/AlertsWeek.tsx`, data from `GET /scenario`). In live mode, or with `?adate=` or `?source=stored`, it opens on the stored alerts (`GET /alerts`). A day with no forecast is drawn as a gap, never as 0%.
- **Flood map colours**: the map opens on the `situation` layer, built from real data only: `GET /alerts/latest` + `GET /predictions?target_date=` (used only if the latest stored day is at most 4 days old), the latest satellite observations (a pass counts for 12 days) and `GET /ingestion/rain-forecast/summary?hours=72`. First match wins: satellite flood water, Danger, Get ready, rain ≥ 75 mm / 72 h, river ≥ 1.25 × its 30-day mean, nothing unusual, no recent data. The simulated week is `?layer=forecast`, or Map layers → Flood forecast.
- **Map layers menu**: boundaries, place names, terrain, river-flow stations, rivers by system (Brahmaputra–Jamuna, Ganges–Padma, Meghna) and the colour layers. Unions, water-level gauges and basins are listed as not available.
- **Map gestures**: at the opening zoom the view is locked on Bangladesh; panning opens up as you zoom in. No drag inertia.

### 3.6h M10: operations intelligence in the Rescue room

Moderators (real or one-click demo) get an **AI plans** view next to **Quick send** in the dispatch column (desktop Requests tab), built in `OpsAssistant.tsx`. Client functions are in `services/operations.ts`.

| UI | Endpoint |
|---|---|
| Situation, team comparison, plan cards and scores | `GET /ops/intelligence?group_id=` |
| Ask the assistant | `POST /ops/intelligence/ask` (`{group_id, question, lang}`) |
| Review and authorise a plan, then Confirm | `POST /ops/assignments` (unchanged; the plan id and score go in `note`) |
| Send as support team (real request, after the lead accepted) | `POST /ops/teams/{id}/order` with `as_support: true` (unchanged) |

The selected plan is drawn by `CommandMap` through its `plan` prop: dashed road routes with a "Proposed" label per team, and a thin dotted straight line where no road route exists. Nothing is written until the moderator presses Confirm. Demo requests take one team, so only a plan's lead can be sent there. Browser tests: `tests/e2e/ops-assistant.spec.ts`.

### 3.6i Official river levels, government shelters, national rivers

| UI | Source |
|---|---|
| Rain & rivers > gauges; Alerts district detail (`FfwcLevels.tsx`) | `GET /hydro/ffwc/levels` |
| Shelters view, under the OpenStreetMap places (`OfficialShelters.tsx`) | `GET /geospatial/shelters/official?lat=&lng=` |
| Flood map > Map layers > Government shelters (DDM) | `GET /geospatial/shelters/official` |
| Flood map > Map layers > All mapped rivers (OpenStreetMap) | static `/geo/rivers-national-osm.json`, loaded when switched on |

Show `status: "stale"` as "not live" with `table_date`; never render a missing `latest` as 0. Keep FFWC forecasts attributed to FFWC. Shelters is under **More** in the header and is no longer in the phone bottom bar. Browser tests: `tests/e2e/official-data.spec.ts`.
