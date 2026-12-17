# Climate Shield Backend (Rokkha)

Climate Shield is a climate-risk platform under development for **Bangladesh**, built for the AI Builders Congress
Climate Shield challenge (repository: **Rokkha**). Its goal is to help protect **people and physical assets from
floods**: where flooding has happened, where it could happen, and which buildings and how many people are exposed.

This folder contains the backend: the application that receives requests, validates data, performs calculations,
stores records in MongoDB, and returns results to the frontend.

**What works today:**

- Geospatial tools: point-in-polygon, WGS84 distances, path lengths, multi-point and named-zone analysis.
- Real geographic data: Dhaka District and all 64 district boundaries, Dhaka's rivers, canals and drains.
- Nationwide **flood history**: 10 satellite-observed flood events (2016–2024) and a modelled river-flood hazard map.
- **Assets** (hospitals, schools, shelters, …) with people and value, their **flood exposure**, and map queries
  ("near this point", "inside this area").
- **Environmental-data ingestion**: historical rain (ERA5), river flow (GloFAS) and forecast rain (GFS) for 64
  district sites and 9 verified river sites, stored with full provenance and a call budget.
- Persistent storage in **MongoDB Atlas**, with geospatial indexes.
- 187 automated tests.

**What does not exist yet:** a trained flood-forecasting model, flood labels and an ML dataset, flood alerts,
scheduled (automatic) ingestion, user accounts.

> This is a development prototype, not an operational flood-warning service. Flood history and modelled hazard
> describe the past and possible floods; **nothing here is a forecast** or a flood probability.

## Contents

1. [Project goal](#1-project-goal)
2. [Current implementation](#2-current-implementation)
3. [Technology stack](#3-technology-stack)
4. [How the backend is organized](#4-how-the-backend-is-organized)
5. [Run the backend locally](#5-run-the-backend-locally)
6. [API endpoints](#6-api-endpoints)
7. [Try the API without writing code](#7-try-the-api-without-writing-code)
8. [Coordinate and validation rules](#8-coordinate-and-validation-rules)
9. [Data sources, licenses and limitations](#9-data-sources-licenses-and-limitations)
10. [Errors and troubleshooting](#10-errors-and-troubleshooting)
11. [Testing](#11-testing)
12. [Development roadmap](#12-development-roadmap)
13. [The flood model: design and measured results](#13-the-flood-model-design-and-measured-results)
14. [Working on the project](#14-working-on-the-project)

## 1. Project goal

The planned forecasting product will estimate:

> The probability that a clearly defined flood event will occur within a geographic grid cell during the next
> 24 hours.

A grid cell is a small area on a map, so risk can be shown per area instead of one value for a whole city.

What is already decided or prepared:

- **Observed flood labels:** the flood grid in `data/flood/` records, for every ~90 m cell in Bangladesh, in which
  of 10 satellite-observed events flood water was seen. These are candidate training labels (with known gaps,
  see section 9).
- **Where floods happen most:** a ranking of all 64 districts by observed flood frequency.
- **Exposure:** assets with people (`occupancy`) and value (BDT), combined with flood history and hazard.

Still open:

- Forecast grid-cell size for the model: [not yet defined; the flood data grid is ~90 m].
- Flood-event definition and thresholds for labels: [not yet defined].
- Weather and river data: **selected and ingested** (ERA5 rain, GloFAS discharge, GFS forecast rain; section 9).
- Alert thresholds: [not yet defined].

Rainfall alone will not be treated as proof of flooding. Being inside a supplied polygon does not, by itself,
establish flood risk.

## 2. Current implementation

| Capability | Current state |
| --- | --- |
| FastAPI application | Implemented; version `0.5.0` |
| MongoDB Atlas persistence | Implemented: connected at startup, indexes created automatically |
| Health endpoints (app and database) | Implemented |
| Weather observation creation and retrieval | Implemented, stored in MongoDB (manual input only) |
| Saved locations | Implemented, stored in MongoDB |
| GeoJSON Point, MultiPoint, LineString, Polygon, MultiPolygon, Feature, FeatureCollection | Validated |
| Point inside/outside/on-boundary, polygon holes, invalid-polygon rejection | Implemented |
| WGS84 geodesic distance and path (LineString) length | Implemented (GeographicLib) |
| MultiPoint in zone, distances from a reference point, point in named zones | Implemented |
| Dhaka District boundaries (district + 7 upazilas / city corporations) | Implemented (HDX) |
| All 64 district boundaries of Bangladesh | Implemented (HDX, simplified) |
| Dhaka rivers, canals, drains; nearest waterway | Implemented (OpenStreetMap) |
| Nationwide observed flood history and modelled flood hazard | Implemented (UNOSAT, JRC) |
| Asset management (create, list, update, delete, filters, totals) | Implemented, stored in MongoDB |
| Asset flood exposure (one asset and reports) | Implemented |
| Assets near a point / inside an area | Implemented (MongoDB `2dsphere` index) |
| CORS for frontend development servers | Implemented |
| Rain and river-data ingestion (ERA5, GloFAS, GFS) with provenance, resumable runs, call budget | Implemented (started manually) |
| Satellite flood observations per district and Sentinel-1 pass, April 2016 to now (flood-model labels and live inputs) | Implemented (Copernicus GFM; refreshed by the daily update) |
| Model inputs (features) with a no-future-data rule; training table | Implemented (21,165 rows, 2016–2024, in `data/ml/`) |
| Flood prediction API (`/predictions`) and alerts with assets at risk (`/alerts`) | Implemented; uses the trained model in `data/models/` |
| Training and evaluation script (baselines, calibration, alert thresholds, report) | Implemented |
| Recent rain for the days ERA5 lacks (`rain_recent`, GFS) | Implemented |
| Daily update script (refresh data, predict today, list alerts) | Implemented; runs every morning on GitHub Actions once the `MONGODB_URI` repository secret is set (`.github/workflows/daily-update.yml`) |
| Trained flood model with measured results | Implemented: better than the baselines on 2023–2024 and again on 2025; weak on new floods (see [section 13](#13-the-flood-model-design-and-measured-results)) |
| User accounts: register, log in, save a home location, flood report for it (`/auth`) | Implemented (passwords hashed with scrypt; login slowed after 5 wrong passwords) |
| Read-only mode for a public server (`PUBLIC_READ_ONLY`) and a Render deploy file (`render.yaml`) | Implemented; the service itself must be created in the Render dashboard |
| Roles: user, rescuer, admin (`scripts/set_role.py` makes the first admin; admins change roles through `/admin`) | Implemented |
| Rescue requests (SOS): sent without a login, followed by the sender, handled by rescuers (`/sos`) | Implemented |
| Hospitals, clinics and shelters from OpenStreetMap as assets (3,162 places) | Implemented (`data/assets/`, `scripts/import_osm_facilities.py`) |
| General rate limiting, password reset, email check | Not implemented |

Weather observations are submitted through the API. The weather module does **not** fetch live weather.

## 3. Technology stack

### Used by the backend

| Technology | Purpose |
| --- | --- |
| Python 3.12 (tested) | Programming language |
| FastAPI | HTTP API and interactive documentation |
| Pydantic v2, pydantic-settings | Validation, response schemas, configuration from `.env` |
| Uvicorn | Local ASGI server |
| MongoDB Atlas + PyMongo (async) | Persistent storage, geospatial indexes and queries |
| Shapely | Planar geometry (containment, validity, nearest points) |
| GeographicLib | Distances on the WGS84 ellipsoid |
| NumPy | The flood grid (compressed arrays) |
| httpx | Calls to Open-Meteo (ingestion) and the test client |
| XGBoost (`xgboost-cpu`) | Loads the trained flood model and computes predictions |
| pytest | Automated tests |

Offline scripts additionally use **Rasterio** and **pyogrio** (data preparation) and **scikit-learn** (model
evaluation and probability calibration during training), all in `requirements-dev.txt`. The API itself does not
need them.

### Planned technologies

| Technology | Planned purpose |
| --- | --- |
| GeoPandas | Geographic dataset processing, if needed |

The database is **MongoDB Atlas**. This backend does not use PostgreSQL, PostGIS, or microservices.

## 4. How the backend is organized

The backend is a **modular monolith**: one application divided into modules.

```text
Frontend or API client
        |
        v
Router: receives the HTTP request            (router.py)
        |
        v
Service: application logic and calculations  (service.py)
        |
        v
Repository: stores or reads records          (repository.py)
        |
        v
MongoDB Atlas  /  read-only data files in data/
```

Calculation-only requests (for example distance) do not use storage. Modules talk to each other through public
service functions; for example the assets module asks the geospatial module `find_district()` instead of reading
its files.

### Source structure

```text
Rokkha/
├── .gitignore
└── Backend/
    ├── app/
    │   ├── core/
    │   │   ├── config.py          settings from .env (MongoDB, CORS)
    │   │   └── database.py        MongoDB connection + index creation
    │   ├── modules/
    │   │   ├── assets/            assets, exposure, near/within queries
    │   │   ├── geospatial/        geometry tools, boundaries, waterways, flood
    │   │   ├── weather/           weather observations
    │   │   ├── ingestion/         rain and river data from Open-Meteo
    │   │   ├── prediction/        model inputs, training table, flood predictions
    │   │   ├── alerts/            alerts from predictions + assets at risk
    │   │   ├── accounts/          user accounts, roles, login, home location, report for it
    │   │   └── rescue/            rescue requests (SOS) and their handling
    │   └── main.py                app, startup/shutdown, routers, CORS
    ├── data/
    │   ├── boundaries/            Dhaka District + 64 districts (+ README)
    │   ├── waterways/             Dhaka rivers, canals, drains (+ README)
    │   ├── flood/                 flood history, flood grid (+ README)
    │   ├── ingestion/             measuring sites: 64 districts + 9 rivers (+ README)
    │   ├── labels/                satellite flood observations = model labels (+ README)
    │   ├── ml/                    fixed district inputs, training table (+ README)
    │   └── models/                the trained model, its description and test report
    ├── docs/
    │   └── FRONTEND_API_GUIDE.md  guide for the frontend developer
    ├── scripts/                   rebuild the data files from their sources
    ├── tests/                     442 automated tests
    ├── ml/                        (placeholder)
    ├── pytest.ini
    ├── requirements.txt           pinned API dependencies
    ├── requirements-dev.txt       + tools for the data scripts
    └── readme.md
```

## 5. Run the backend locally

### Requirements

- Git, Python 3.12 (tested on Linux; newer versions are untested), a terminal.
- A MongoDB database: **MongoDB Atlas** (the project database) or a **local MongoDB in Docker**.
- Docker, to run the automated tests (they use their own local test database).

### Step 1: Clone and enter the backend

```bash
git clone https://github.com/yunuszoro46-sketch/Rokkha.git
cd Rokkha/Backend
```

Run every command below from `Backend/`.

### Step 2: Create and activate a virtual environment

```bash
python -m venv .venv
source .venv/bin/activate          # Windows PowerShell: .\.venv\Scripts\Activate.ps1
```

### Step 3: Install the dependencies

```bash
python -m pip install --upgrade pip
python -m pip install -r requirements.txt
```

Only to rebuild the data files: `python -m pip install -r requirements-dev.txt`.

### Step 4: Create `Backend/.env`

`.env` holds your database connection. It is in `.gitignore`: **never commit it or paste it into chats.**

**Option A — MongoDB Atlas:**

```dotenv
MONGODB_URI=mongodb+srv://<db_user>:<db_password>@<your-cluster>.mongodb.net/?retryWrites=true&w=majority
MONGODB_DATABASE=climate_shield
```

In Atlas, add your computer under **Network Access**. If the password contains `@ : / ? # %`, URL-encode them
(`@` → `%40`, `:` → `%3A`, `/` → `%2F`, `#` → `%23`, `%` → `%25`).

**Option B — local MongoDB in Docker (no account needed):**

```bash
docker run -d --name rokkha-dev-mongo --restart unless-stopped -p 127.0.0.1:27017:27017 mongo:8.2
```

```dotenv
MONGODB_URI=mongodb://127.0.0.1:27017
MONGODB_DATABASE=climate_shield
```

`mongo:8.0` does not start on Linux kernel 6.19+ (MongoDB issue SERVER-121912); `8.2` does.

Optional: `CORS_ORIGINS=["http://localhost:4200"]` if a frontend runs on another address
(defaults: `localhost:3000` and `localhost:5173`).

### Step 5: Start the server

```bash
python -m uvicorn app.main:app --reload
```

At startup the server connects to MongoDB and creates its indexes; it prints `MongoDB connected successfully!`.
If MongoDB is unreachable, the server does not start (see section 10).

### Step 6: Open the application

- Interactive Swagger UI: http://127.0.0.1:8000/docs
- Health: http://127.0.0.1:8000/api/v1/health → `{"status": "healthy"}`
- Database: http://127.0.0.1:8000/api/v1/health/database → `{"database": "MongoDB", "status": "connected"}`
- OpenAPI schema: http://127.0.0.1:8000/openapi.json

### Hosting on Render

**Hosted since 13 November 2026 at `https://rokkha-backend.onrender.com`** (API under `/api/v1`, interactive
docs at `/docs`). The steps below are how it was set up, for anyone who has to repeat it.
The portal (frontend) is hosted on Vercel at **`https://rokkha-app.vercel.app`**, built from the `production` branch.
Since 17 Nov 2026 every push to `production` that changes `Frontend/` is deployed automatically by the GitHub Action
`.github/workflows/deploy-frontend.yml` (about one minute). The older address `rokkha-portal.vercel.app` no longer exists.
Login and location were checked end to end on 17 Nov 2026. The backend's register, login and location endpoints
worked; the faults were in the portal (no visible login state, GPS snapped to the district centre, invented
numbers on the location card) and were fixed on the `production` branch.

The file `render.yaml` in the repository root describes the hosted backend, so nothing has to be typed into
Render except the database secret.

1. On [render.com](https://render.com) choose **New > Blueprint** and pick this GitHub repository.
2. Render reads `render.yaml` and asks for one value: **`MONGODB_URI`**. Paste the Atlas connection string there
   (the same one as in `Backend/.env`). It is stored by Render as a secret and never enters the repository.
3. In MongoDB Atlas, under **Network Access**, allow the hosted server to connect. Render's free plan has no
   fixed address list that is easy to maintain, so the simple choice is "allow access from anywhere"
   (`0.0.0.0/0`); the database is then protected by its user name and password only, so that password must be
   long and random.
4. When the deploy is green, open `https://<service-name>.onrender.com/api/v1/health`. It must answer
   `{"status": "healthy"}`. If the deploy fails with a MongoDB timeout, step 3 is missing.
5. In Vercel, set the frontend's `NEXT_PUBLIC_API_URL` to `https://<service-name>.onrender.com/api/v1` and
   redeploy the frontend.

What the hosted copy is set to do (all in `render.yaml`):

| Setting | Value | Why |
| --- | --- | --- |
| `PUBLIC_READ_ONLY` | `true` | Anyone on the internet can reach this server. In this mode ingestion runs, new predictions, weather records and saved locations are refused with **403**, and changing assets needs an admin login. Reading, the point checks, user accounts and rescue requests work normally |
| `GROQ_API_KEY` / `GROQ_MODEL` | empty / `llama-3.1-8b-instant` | Optional. Lets `POST /assistant/explain` reword facts the page already holds (e.g. the flood-report chat) in plain English or Bangla. The model only sees the facts sent; any answer with a number not in them is dropped. Empty key = off, pages keep their own answers. Never a source of forecasts or places |
| `SOS_AI_SUMMARY` | `true` (default) | `true`: after a help request is saved, a short summary of the sender's own answers is written with Groq (needs `GROQ_API_KEY`) and stored beside the request for moderators. Name, phone and coordinates are never sent. On since 17 Dec 2026 by the project owner's decision; `false` is a kill switch and means nothing leaves the server. It shares redacted emergency text with a third party (Groq), and needs `GROQ_API_KEY` set on the server |
| `DEMO_TEAMS_SELF_DISPATCH` | `false` (default) | `true`: demo teams go to demo people on their own (the old behaviour). `false`: only moderator assignments move them |
| `OPS_ROAD_ROUTING` / `OPS_ROUTER_URL` | `true` / OSRM public server | Road distances for rescue recommendations; off (tests) or unreachable: straight line × 1.3, marked estimated |
| `DEMO_WORLD_ENABLED` | `true` (default) | The Command centre's simulated people in need and 8 demo teams with rosters (same for every viewer, nothing stored per tick). Demo teams move when a moderator assigns them (see `DEMO_TEAMS_SELF_DISPATCH`) and answer assignments on their own. `false` switches them off; a real moderator can also toggle them with `PUT /ops/demo-world` |
| `CORS_ORIGINS` | the Vercel address and localhost | Only these websites may call the API from a browser. Add the address here if the frontend moves |
| Start command | `uvicorn app.main:app --host 0.0.0.0 --port $PORT` | One process, no `--reload` |
| Region | Singapore | Closest to Bangladesh |

Every answer also carries standard browser protections, set in `app/main.py`: `X-Content-Type-Options: nosniff`,
`X-Frame-Options: DENY` and `Content-Security-Policy: frame-ancestors 'none'` (no showing the API inside another
site), `Referrer-Policy: no-referrer` and `Strict-Transport-Security` (HTTPS only). The portal sets the same in
`Frontend/next.config.mjs`.

Limits to know:

- **Memory.** The free plan gives 512 MB. Measured on 13 November 2026, the backend uses about 165 MB after
  start and about 400 MB once the flood grid is loaded (first point check), with a peak of 426 MB. That fits,
  but with little room: many logins at the same moment could push it over, and Render would restart it.
- **Sleep.** A free service sleeps after 15 minutes without requests; the next request then takes about a
  minute. Open the site a few minutes before a demo.
- **New data still comes from a developer's machine.** The daily update (ingestion and predictions) is run
  locally against the same Atlas database, so new predictions appear on the hosted server by themselves. New
  satellite passes are a file in the repository: they reach the hosted server when that file is committed.

## 6. API endpoints

All module paths start with `/api/v1`. Full request and response shapes: `/docs`, or
[docs/FRONTEND_API_GUIDE.md](docs/FRONTEND_API_GUIDE.md).

### General

| Method | Endpoint | Purpose |
| --- | --- | --- |
| GET | `/` | Basic project information |
| GET | `/api/v1/health` | Application health |
| GET | `/api/v1/health/database` | MongoDB connection health (503 if unavailable) |

### Weather

| Method | Endpoint | Purpose |
| --- | --- | --- |
| POST | `/weather/observations` | Create a weather observation |
| GET | `/weather/observations` | List observations (oldest first) |
| GET | `/weather/observations/{record_id}` | One observation |

### Assets

| Method | Endpoint | Purpose |
| --- | --- | --- |
| POST | `/assets` | Create an asset (district filled in automatically; outside Bangladesh → 422) |
| GET | `/assets?asset_type=&criticality=&district_pcode=` | List with totals of people and value |
| GET | `/assets/{asset_id}` | One asset |
| PATCH | `/assets/{asset_id}` | Change only the fields sent |
| DELETE | `/assets/{asset_id}` | Delete (204) |
| GET | `/assets/near?lng=&lat=&max_distance_m=` | Assets within a radius, nearest first |
| POST | `/assets/within` | Assets inside a Polygon or MultiPolygon |
| GET | `/assets/{asset_id}/exposure` | Flood exposure of one asset |
| GET | `/assets/exposure` | Exposure report for all (filtered) assets |

### Geospatial tools

| Method | Endpoint | Purpose |
| --- | --- | --- |
| POST, GET | `/geospatial/locations`, `/geospatial/locations/{location_id}` | Saved named locations |
| POST | `/geospatial/spatial-analysis/point-in-polygon` | Point vs Polygon / MultiPolygon |
| POST | `/geospatial/spatial-analysis/distance` | WGS84 distance between two points |
| POST | `/geospatial/spatial-analysis/linestring-length` | Length of a path |
| POST | `/geospatial/spatial-analysis/multipoint-in-zone` | Which points are inside a zone |
| POST | `/geospatial/spatial-analysis/multipoint-distances` | Distances from a reference point, nearest |
| POST | `/geospatial/spatial-analysis/point-in-zones` | Which named zones (FeatureCollection) contain a point |

### Boundaries, waterways and floods

| Method | Endpoint | Purpose |
| --- | --- | --- |
| GET | `/geospatial/boundaries?admin_level=2\|3` | Dhaka District and its 7 units |
| POST | `/geospatial/boundaries/locate` | Which Dhaka unit contains a point |
| GET | `/geospatial/waterways?waterway_type=` | Count and length of Dhaka rivers, canals, drains |
| POST | `/geospatial/waterways/nearest` | Nearest river / canal to a point (Dhaka District) |
| GET | `/geospatial/flood/events` | The 10 observed flood events (+ skipped event, method) |
| GET | `/geospatial/flood/districts?limit=&division=` | 64 districts ranked by observed flood frequency |
| GET | `/geospatial/flood/districts/{pcode}` | One district, event by event |
| GET | `/geospatial/flood/districts/{pcode}/satellite-observations?start_date=&end_date=&min_observed_share=` | Satellite flood timeline of one district (Copernicus GFM): every Sentinel-1 pass, with `flooded` true/false/null |
| GET | `/geospatial/flood/satellite-observations/latest?date=&max_age_days=` | For a map: the newest satellite pass of every district on or before a day (default today, at most 30 days old), in one call |
| POST | `/geospatial/flood/check` | Flood history and modelled hazard at any point |

### Ingestion

| Method | Endpoint | Purpose |
| --- | --- | --- |
| GET | `/ingestion/sites?kind=district\|river` | Measuring sites (+ excluded river candidates and why) |
| POST | `/ingestion/runs` | Start a run (202; continues in the background) |
| GET | `/ingestion/runs`, `/ingestion/runs/{run_id}` | Run log: status, pieces, values written, calls spent, message |
| GET | `/ingestion/coverage` | What the archive holds, per dataset: first and last stored day, days stored, sites, and the **missing periods** (runs of days with nothing stored, never filled in). Satellite: pass days, months with no pass, skipped scenes. The forecast entry says only the latest forecast is kept. Counts and dates only; cached 10 minutes |
| GET | `/ingestion/freshness` | How current and complete each input is, **per source** (ERA5, GFS recent, GloFAS, GFS forecast, Sentinel-1 passes, JRC hazard): `status` fresh/stale/missing/static judged against that source's own expected delay, latest observation, `last_successful_ingestion`, `last_error`, 30-day (7 for GFS recent) coverage with `missing_periods`, validation counts, `suitable_for_forecasting` with a reason, and a `readiness` block (can a forecast for today be built, which inputs are reduced). Nothing stored = `missing`, never zero |
| GET | `/ingestion/usage` | Open-Meteo calls spent this hour / today vs the budget |
| GET | `/ingestion/rain?site_id=&start_date=&end_date=` | Daily rain (ERA5) |
| GET | `/ingestion/rain-recent?site_id=&start_date=&end_date=` | Daily rain of the last days (GFS), kept apart from ERA5 |
| GET | `/ingestion/river?site_id=&start_date=&end_date=` | Daily river discharge (GloFAS) |
| GET | `/ingestion/rain-forecast?site_id=` | Latest hourly rain forecast (GFS) |
| GET | `/ingestion/rain-forecast/summary?hours=72` | Every district's forecast rain total for the next 6–168 hours after its latest fetch, with `hours_covered` and the valid window (map layer) |

Run kinds: `rain_history` and `river_history` (need `start_date`, `end_date`), `rain_forecast` and `river_forecast`
(`forecast_days` 1–7), and `rain_recent` (`past_days` 1–30: the last finished days from GFS). Optional `site_ids` limits a run to some sites. Only one run at a time (409 otherwise).

### Flood prediction and alerts

| Method | Endpoint | Purpose |
| --- | --- | --- |
| GET | `/predictions/model` | Is a trained model loaded? Its description, test results and alert thresholds |
| POST | `/predictions` | Predict all districts for `{"target_date": "YYYY-MM-DD"}` from stored data and store the result |
| GET | `/predictions?target_date=` | The stored predictions for a day |
| GET | `/alerts?target_date=&min_level=watch\|alert` | Districts over the alert thresholds, with the registered assets in each |
| GET | `/alerts/history?target_date=` | Audit trail of how that day's alert levels changed between issues: `created`, `escalated`, `de_escalated`, `resolved`, each with the old and new level and the time. Stored in the `alert_events` collection by `POST /predictions`; re-issuing identical results adds nothing |
| GET | `/alerts/latest` | `{latest_stored_day, latest_day_with_alerts}`: the newest day with any stored forecast, and the newest day with at least one Get ready or Danger level (`null` when none). Read-only; used by the Current warnings page so an empty day can point to the latest real warnings (M08) |
| GET | `/predictions/model/review` | The second-look evaluation of the serving model: reproduced numbers, per-year Watch/Alert recall and precision, edge over the "same as last satellite pass" baseline with a district-cluster bootstrap interval, month sensitivity, leave-one-division-out, and every candidate model compared. `applies_to_current_model` is false when the saved review was made on a different model file (compared by sha256). 404 when no review is stored |

**Alert lifecycle.** Each alert from `/alerts` now carries `source` (`rokkha_model`), `official: false` (never an FFWC or
government warning) and a `lifecycle` block: `status` (`active`, `withheld` or `expired`), `publishable`, `reasons`
(`outside_tested_season`, `expired`, `no_prediction`), `caveats` (`recent_rain_from_gfs_analysis`) and the
`valid_from` / `valid_until` window (the Dhaka calendar day of the target date). The model was only tested on
**April to November**, so outside those months alerts are returned but marked `withheld`, not hidden. The list response adds
`publishable_count` and `validated_months`. The decision logic is in `app/modules/alerts/policy.py`; thresholds are
unchanged (Watch 0.1818, Alert 0.375).

**Validation before storage (`app/modules/ingestion/validation.py`, processing version `ingest-2`).** Every fetched value is checked
before it is written. Rejected (kept in `ingestion_quarantine`, never in the data collections): non-numeric, non-finite, negative. Flagged (stored, with
`validation.status = "flagged"`): rain above 800 mm/day or 200 mm/hour, river discharge above 10x the site's own reference mean; these are review flags
chosen far above ordinary values, not physical limits. A missing value is stored as `missing: true`, never as zero. A whole site response is
refused (`StructuralFault`, quarantined) when its grid cell is more than 0.5 degrees from the site (swapped or shifted order), its clock is not UTC, its
series are missing, mismatched in length, contain a bad or duplicate date, a date outside the asked range, or an observation dated in the future. A piece
where more than half the sites fault stores nothing and fails the run with the reason. Accepted values carry `data_class`
(`reanalysis_rain`, `weather_model_analysis`, `forecast_rain`, `modelled_river_discharge`), `ingestion_kind`, `processing_version` and `validation`. Run documents
gain `validation: {accepted, flagged, rejected, sites_rejected}`. Recovery: upserts are idempotent by `_id`; a history piece reaching into the last 14 days is asked again for
days the source had no value for yet (ERA5/GloFAS fill late); older missing days are not re-asked.

**District evidence.** `GET /evidence/districts` lists the 64 districts (`forecast_supported`); `GET /evidence/districts/{pcode}?target_date=` returns one district's
`forecast` (the stored prediction: `prediction_id` = `pcode|date`, `level`, `probability`, `model_version`, `issued_at`, `data_through`, `input_quality`), `alert`
(`status` active/withheld/expired/none/unavailable, `lifecycle` from the same `alerts.policy.evaluate` as `/alerts`, the district's `history`), `evidence[]`
(rain, river, satellite, hazard, rain_forecast; each with `source`, `kind`, `status`, `observed_at`, `relevance`, `freshness`, `facts`, `limitations`, `technical`),
`missing[]` and `data_trust` (per-source freshness and `readiness`, which describes the data stored *today*). A day with no stored forecast answers 200 with
`forecast.status = "unavailable"`: never low risk. Hazard is `static`, never a current observation; river is `modelled` and `regional` unless the link is `verified_local`; a stored rain forecast
is shown only for days it covers. Read-only; unknown district 404.

**Input quality on predictions.** New prediction documents carry `input_quality` (`rain.last_day`, `rain.days_filled_from_gfs`, `river.last_day/days_behind`,
`satellite.last_pass_day/days_since_last_pass`, `notes[]`). `data_through` is only the last day asked for; this block says how old each input really was. Features, model and thresholds are unchanged.
`GET /predictions/model/review` gains `missed_floods` (from `scripts/forecasting/missed_flood_analysis.py`): at the Watch line, 2023-24 caught 68 of 109 floods (41 missed, 127 false alarms), 2025
caught 54 of 83; misses sorted by rule into data quality / alert policy / model limit / feature limit, threshold counterfactuals and persistence/rain baselines.
`scripts/forecasting/input_quality_audit.py` writes `data/ml/input_quality_audit.json` (pipeline trace and per-feature reliability).

**Alerts on stored predictions (what the Alerts page reads).** `GET /alerts?target_date=` now also returns `issued_at`,
`data_through` and a `day` block (`in_tested_season`, `expired`, `reasons`, `valid_from`, `valid_until`) so "no alerts" can
be told apart from "nothing can be said": 404 means no forecast is stored for that day (missing information, never "no risk").
`GET /alerts/history?target_date=` adds `predictions_stored` and `issued_at`, and orders events by time then district.
Events are written only when predictions are issued (`POST /predictions`); reading never adds one.

**River-link credibility.** A district's river input in the model is the nearest of nine GloFAS model cells, chosen by
distance (`data/ml/district_static.json`). `GET /geospatial/river-links` and `GET /geospatial/river-links/{pcode}` say how far
each link can be trusted: `verified_local` (cell inside the district and its matched HydroRIVERS reach crosses it),
`verified_catchment` (river-network connection plus a shared level-7 sub-basin, with `direction` upstream/downstream),
`nearby_unverified` (within 50 km, not shown to be connected), `not_local` (over 50 km, not connected), `unavailable`. Result for the 64
districts: 6 / 23 / 5 / 30 / 0. "Verified" means dataset-derived checks agree, not an official gauge. The rules are in
`app/modules/geospatial/river_links.py`; `scripts/geospatial/build_river_link_credibility.py` rebuilds
`data/ml/river_link_credibility.json` (classes and numbers only, no river geometry) from the git-ignored HydroSHEDS files.
`/predictions/model/review` gains `river_inputs` (link counts and the isolated experiment
`scripts/forecasting/river_link_experiment.py`: hiding river inputs where the link is not local lowered the main score,
test 0.46 to 0.41, so nothing is promoted and the delivered model is unchanged).

**Milestone 03: forecasting without satellite persistence (experimental, not promoted).** The delivered model
predicts satellite-observable flooding on the target day and leans on three satellite-history inputs
(`last_flooded_share`, `days_since_last_observation`, `max_flooded_share_14d`). `scripts/forecasting/m03_no_persistence.py`
builds an isolated candidate without them (rain accumulations, anomalies and trends; GloFAS modelled discharge and trends;
static geography from HydroRIVERS/HydroBASINS/JRC; month) and compares, on identical rows, A production, B candidate,
C rain-only, D "same as last pass" and E monthly climatology. Feature builder and lineage table: `scripts/forecasting/m03_features.py`.
Removing persistence does not turn this into an early-warning model: the target is unchanged (same-day satellite flooding).

- Protocol and promotion criteria were written **before** training: `data/ml/experiments/m03_protocol.json` (sha256 `0af8018f…`).
  Features and options are chosen on 2016-19 → 2020-21; the final recipe fits 2016-21, picks rounds and calibrates on 2022;
  2023-24 and 2025 are reported only. Earlier exposure of 2023-25 results (experiments.json) is disclosed in the protocol.
- Daily and upstream rain (tier 2) needs the full 64-district ERA5 series; it is read from the **local** `rain_daily`
  collection (2016-2025, Mar-Nov, filled through the validated `rain_history` ingestion). It competed in the inner selection and lost (0.191 vs 0.201).
- Result: B does not qualify (2022 PR-AUC 0.49 vs 0.81, district-bootstrap 95% CI of the difference −0.43 to −0.20; Brier 0.029 vs 0.016;
  341 vs 55 false alarms at Watch; leave-one-division-out mean 0.35 vs 0.71). Production is unchanged (sha256 `dc6e76c9db88e0dd…`, Watch 0.1818, Alert 0.375).
- `scripts/forecasting/m03_matched_alarm_check.py` (post-hoc, cannot promote) holds B to production's 2022 false-alarm rate:
  onset floods caught 12 vs 11 (2022), 39 vs 18 (2023-24, at twice the false alarms), 9 vs 10 (2025). Rain and modelled river flow alone are not yet a reliable early signal.
- Outputs: `data/ml/experiments/m03_no_persistence.json`, `m03_matched_alarm_check.json`, and the candidate booster in
  `data/ml/experiments/m03_candidate/` (NOT a production artifact). Tests: `tests/test_m03_no_persistence.py`.
- `GET /predictions/model/review` gains `experimental_candidate` (status `experimental`, shas, A-E per period, subsets, LODO,
  calibration, seeds, criteria, `qualifies`, `matched_false_alarm_check`, `decision`); `null` when the file is absent.
- XGBoost here is a CPU build (`USE_CUDA` off); the GPU path would need a different build, so only the CPU benchmark is recorded (`compute`).

**Milestone 04: lead-time research (experimental, not promoted).** Same label (satellite-observable flooding on day T),
but the information is taken from issue day T−k (k = 1, 3, 5, 7): `build_features(T−k)`, exactly what production would have
known then (all 23,650 table rows reproduce at k = 0 from local sources, 0 differences). Protocol written first:
`data/ml/experiments/m04_protocol.json` (sha256 `e0a4731c…`); criteria judged at k = 3 on 2022; 2023-24 and 2025 reported only.
`scripts/forecasting/m04_lead_time.py` compares, on identical rows and at the same 2022 false-alarm rate, a lead-time XGBoost
(production inputs as of T−k, earlier satellite passes allowed, plus the M03 extras), production's own result reused, persistence,
climatology and rain-only.

- Result: not qualified. At 3 days the model scores 0.65 vs persistence 0.62 on 2022 (95% CI of the difference −0.06 to +0.15), and
  0.28 vs 0.32 / production-reused 0.34 on 2023-24. Floods not yet visible at issue: 17 vs 10 of 46 (2022) but 13 vs 13 of 71 (2023-24).
  Days ahead, most skill still comes from earlier satellite passes; forecast rain was not part of this study.
- Outputs: `data/ml/experiments/m04_lead_time.json` and `m04_candidate/` (not a production artifact). Tests: `tests/test_m04_lead_time.py`
  (no information from the issue day or later can reach a lead-k row).
- `GET /predictions/model/review` gains `lead_time_research` (per lead and period: PR-AUC, Brier, caught, false alarms,
  new floods caught for the candidate, production reused, persistence, climatology and the same-day reference; criteria; `decision`).

**Milestone 05 (research, local only): archived rainfall forecasts.** M04 used rain that had already fallen. M05 asks whether the
forecast a weather centre had published *before* the issue day adds skill. Archive semantics, checked against the official
docs and by probing: Open-Meteo's *Previous Runs API* (`precipitation_previous_dayN` = "predicted N x 24 h before valid time")
holds ECMWF forecasts only from Feb 2024 (GFS from Jan 2024); 2022-2023 are empty. The *Historical Forecast API* only stitches the
first hours of each run (no lead time), so it is never used; the *Single Runs API* adds nothing (ECMWF from Mar 2024, others
Apr 2026). The archive does not return run initialisation times: they are stored as `null`, with the nominal lead and the latest
possible run time labelled as derived. So the experiment is a **proxy, not an operational backtest**, and **exploratory**: fit on
one year, test on the other (then swapped); the original 2016-21 / 2022 / 2023-24 / 2025 split cannot exist for forecast features.

- Data: `scripts/forecasting/m05_archive.py` fetched ECMWF IFS 0.25 degree, offsets 2-7 days, hourly, 64 district centroids,
  Apr-Nov 2024 and 2025, into the isolated LOCAL collections `rain_forecast_archive` (188,928 documents, 355 MB, all valid, missing kept
  as null) and `rain_forecast_archive_pieces`, about 2,350 weighted API calls, resumable and idempotent, refusing any non-local database.
  No existing collection was touched. Lead 7 is untestable (it would need `previous_day8`).
- Alignment: for target day T and lead k (issue 00:00 UTC on T-k) day T uses offset k+1 and day T-1 offset k+2, so every run is earlier
  than the issue time; offset k would reach 23 h past it and is rejected by `check_alignment` (`LeakageError`).
- Protocol written before any label was joined: `data/ml/experiments/m05_protocol.json` (sha256 `9b4ca8b2...`). Candidate B1 = logit of the
  M04 lead model + three forecast features (log total, log two-day total, log peak hour), fixed logistic (no search), against B0 (same
  without forecast), M04 L, production reused, persistence, climatology, forecast-only, and a labelled "perfect rain" ceiling (not a forecast).
- Result (outcome C, no meaningful additional skill): at 3 days, tested on 2025, PR-AUC 0.301 vs 0.299 (+0.002, 95% interval -0.042 to
  +0.055); recall at matched false alarms 0.47 vs 0.47; floods not yet visible 14 vs 13 of 51. Swap (test 2024) +0.026, interval spans 0.
  Criteria 1 (skill) and 3 (operating cost) fail. Even perfect same-day rain reaches only 0.364. Forecast daily rain correlates with ERA5
  0.71 (2 days) to 0.52 (7 days). A small gain cannot be excluded, and cannot be shown.
- Outputs: `data/ml/experiments/m05_forecast_rain.json` (no model artifact is saved). Tests: `tests/test_m05_forecast_rain.py` (look-ahead
  attempts rejected, missing never zero, provenance, idempotency, local-only). `GET /predictions/model/review` gains `forecast_rain_research`.

**Milestone 06 (geospatial, local only): catchment, rain sampling and terrain evidence.** Nothing here changes the production model,
its thresholds (Watch 0.1818, Alert 0.375), a river classification, or any model input. It makes the spatial evidence inspectable.
- *Catchment* (`scripts/geospatial/catchment_relations.py` -> `data/ml/catchment_relations.json`, ids/classes/numbers only, no river geometry): for all
  9 river points x 64 districts, the network relation (upstream/downstream/none), river-path km (HydroRIVERS `DIST_DN_KM`), sub-basin overlap share. It
  reproduces the delivered classes exactly (6 / 23 / 5 / 30 / 0) or exits. `app/modules/geospatial/catchment.py` adds `evidence_strength` (a declared
  rule, a review aid): strong/moderate/weak/none. 28 of 30 `not_local` districts connect to none of the nine points; two (Chandpur, Cumilla) have an
  advisory better-connected point, not used by the forecast. All 29 linked districts remain flagged for hydrologist review.
- *Rain sampling* (`scripts/geospatial/rain_cells.py`: `weights|probe|evaluate`): each district's rain is ONE ERA5 0.25 degree cell. That cell covers a
  median 26.6% of the district (61 of 64 under half). The probe fetched the 167 extra cells for Jun-Sep 2024 into isolated local collections
  (`rain_cell_probe_daily/_pieces`, 0 problems, cell identity validated). Against the area-weighted district mean: median daily correlation 0.986, daily MAE
  1.70 mm, but the one cell reached >=50 mm on only 91.6% of the district-mean heavy days (284/310). Verdict: a decent proxy, not a district measurement;
  ERA5 cannot show variation inside a cell and no finer source is available, so no production rain input was changed. `rain_sampling.area_weighted_mean`
  returns None if any cell is missing (never a partial mean).
- *Terrain* (`scripts/geospatial/terrain.py`: `fetch` 27 Copernicus GLO-90 tiles (about 150 MB, AWS Open Data, git-ignored in `data/terrain/raw/`), `analyze`):
  per district elevation, terrain position, river distance, observed flooding and modelled hazard on the 90 m flood grid -> `data/ml/district_terrain.json`.
  The 10-year hazard share reproduces `district_static.json` (max difference 0.001). Before 2024 the share flooded falls from 58% (<2 m) to 14% (>=20 m).
  Held-out test on the three 2024 events, leave-one-division-out, ROC-AUC: flood zones only 0.485; + flooding seen before 2024 0.677; + height 0.744;
  + river distance 0.740 (no gain); terrain only 0.547. So height adds a measurable amount beyond the existing static features, river distance does not.
  This is isolated research on observed cells only (a cell never observed is unknown, not dry; spatial autocorrelation inside a division is not removed).
  It is not wired into any model, and a model change would need its own protocol and approval.
- *API*: `GET /geospatial/spatial-evidence` and `/{pcode}`; `/river-links` gains `river_path_km`, `subbasin_overlap_share`, `evidence_strength`,
  `has_better_evidenced_alternative` (additive). Physical gauges stay unavailable: FFWC stations have names but no coordinates, and none is guessed.
- *Frontend*: Intelligence > Geography (64-district explorer with filter, search and sort), `SpatialFacts` in every alert's evidence panel, a link-strength
  chip in the rescue district panel.
- Tests: `tests/test_m06_spatial.py` (58), `tests/unit/spatialText.spec.ts`, `tests/e2e/geography.spec.ts`.

**Milestone 07 (alerts, rescue, shelters, Check Safety).** An audit first, then only what the evidence justified.
- *Alerts*: the lifecycle (`active|withheld|expired`, audit trail in `/alerts/history`) was already sound; stored alerts had no duplicates and were in order.
  One real gap fixed: ordering used only the chance, so equal chances had no stable order. `alerts_for` now sorts by level, then chance, then name
  (`tests/test_alert_lifecycle.py`). No threshold, model or lifecycle rule changed. Each alert card now says what is expected, why it matters, what to do
  (only while the alert is active), that it is a forecast and not an observation, and when it last changed (from the history already served).
- *Rescue*: audited, not changed. Every board transition is one atomic conditional update (`repository.change_request`), progress steps cannot be skipped
  or reversed, only the primary team may progress a request, and assignments are protected by unique indexes (one active assignment per team and per group).
  **Finding, not changed (needs an operator decision):** the board's direct `POST /sos/{id}/accept` does not stop a team that is already responding from
  accepting a second request (probe: both returned 200). The assignment path forbids this. Blocking it could stop a team helping two neighbouring families,
  so it is left as is and listed for a decision.
- *Shelters*: the data is an unverified OpenStreetMap snapshot (no capacity, status or contact). The page already said so; it now also says Rokkha does not
  know whether a place is open, occupied or has space. No shelter subsystem was built: `docs/SHELTER_VERIFICATION_MODEL.md` lists the data needed first.
- *Check Safety*: new page `/safety` (nav "Check your safety", previously a link to the map). It reads the same `GET /evidence/districts/{pcode}` the Alerts page
  reads and adds no calculation of its own (`lib/safetyResult.ts`, pure and unit-tested). Results: danger, get ready, observed flooding, forecast not current,
  no significant risk detected, uncertain, cannot say. "No significant risk detected" is never "safe", and is only said with a forecast on a current in-season day
  and complete recent data; otherwise the result is "uncertain" or "cannot say". A satellite pass that saw flood water is shown even when the forecast is low.
  The position is matched to a district in the browser and is not sent anywhere.
- Tests: `tests/e2e/check-safety.spec.ts`, `tests/unit/safetyResult.spec.ts`.

**Milestone 07.6 (remediation of the M07.5 audit).** Fixes, each with regression tests; nothing about the model changed.

- **Demo accounts never act on a real request (F-01).** Every request in `/sos` is a real person's; the simulated
  people live in the demo world. `POST /sos/{id}/accept`, `/progress`, `/release`, `/support-request` and `/support`
  now refuse any one-click demo account with **403** (`require_real_rescuer`, audited as `permission_denied`), before
  the request is even looked up, so the answer never says whether a request exists. A demo account still opens the
  board and the Command centre without an email: real requests appear without name, phone, note, AI summary or
  message (`rescue.service.for_viewer`, also for a request the demo team already held), as anonymous pins in
  `/ops/state`, and the assistant only describes the demo world to it. Real rescuers keep every permission.
  Tests: `tests/test_demo_real_sos_boundary.py`. The hosted server ran the old code: check whether its demo team
  still holds a real request and release it as a real admin.
- **One active request per team (F-08).** A team is the primary team on at most one request in `accepted`,
  `en_route`, `arrived` or `in_progress`, on both paths that give a team a request (the board's accept and a
  moderator's order). A second accept answers **409** ("…is already responding to another request. Finish or
  release it first."). Atomic: each active request carries an internal `active_team_id` (never in any answer)
  under the partial unique index `active_team_unique`; release, completion, cancellation and an admin's close
  remove it. A read also catches requests taken before the rule. A moderator re-ordering a team now releases the
  old request before claiming the new one. Supporting another team's request does not count. Tests:
  `tests/test_team_one_active_request.py` (including 6 simultaneous accepts: exactly one succeeds).
- **Secure default for `PUBLIC_READ_ONLY` (F-12).** Explicit `true`/`false` (also `1`/`0`, `yes`/`no`, `on`/`off`)
  is honoured. Missing or empty: **off** only when every MongoDB host is `localhost`/`127.0.0.1`/`::1` and the
  `RENDER` variable is absent (a developer's machine, the test suite); otherwise **on**. Any other value: **on**.
  The deciding rule is printed at startup (`PUBLIC_READ_ONLY=… (…)`) and returned as `public_read_only_source` in
  the admin overview. Tests: `tests/test_read_only_defaults.py`.
- **Satellite observation test (F-18).** `test_rows_are_valid_shares_in_date_order` failed because the daily update
  fetches passes for all twelve months since it began (`scripts/daily_update.py`, `--months 1-12`), while the test
  still required April–November for every row. The data was right; the check was older than that change. It now
  requires the season only for the model's years (to 2025) and checks every row's month against the file's own
  `months` list. No data or behaviour changed.

**Configuration errors no longer echo values.** `Settings` sets `hide_input_in_errors=True`: a missing or invalid setting
names the field but never prints other values such as API keys (`tests/test_config_secrets.py`).

**Experiments (isolated, read-only).** `scripts/forecasting/reproduce_baseline.py` and `scripts/forecasting/experiments.py`
rebuild the baseline and compare candidates without touching the delivered model or any database; they write
`data/ml/baseline_reproduction.json` and `data/ml/experiments/experiments.json`, stamped with the model and training-table
hashes. `scripts/geospatial/audit.py` checks geometry validity, bounding box, area, overlaps, parent codes and the
district-to-river links and writes `data/ml/geospatial_audit.json` (guarded by `tests/test_geospatial_audit.py`).

Each prediction lists the inputs it used (`features`) and `recent_rain_days`: how many of the 30 rain days came
from the GFS recent-days source because ERA5 had not delivered them yet (0 for past dates, about 5 for today).

A trained model is delivered in `data/models/`. **If those files are missing** `GET /predictions/model` says
`not_trained`, `POST /predictions` answers **503**, and there are no alerts. The backend never returns invented
predictions. Alert messages state at most "more than 95%", because the model's highest probabilities are too
confident (section 13).

### User accounts and the report for the user's location

| Method | Endpoint | Purpose |
| --- | --- | --- |
| POST | `/auth/register` | Create an account from `{"name", "email", "password"}` (password at least 8 characters). Returns a login token |
| POST | `/auth/login` | Log in with `{"email", "password"}`. Returns a login token valid for 30 days |
| POST | `/auth/demo` | One-click demo entry: `{"role": "rescuer"}` (or `"admin"`, `"user"`) returns a login for a ready-made demo account, no password. The demo rescuer is in "Rokkha Rapid Response Team". Nobody can log in to the demo accounts with a password; always switched on |
| - | demo moderator limits | The one-click demo admin is read-only on real data: `POST /admin/teams`, `PATCH /admin/users/{id}/team`, `PATCH /admin/users/{id}/role`, `PATCH /admin/users/{id}/status`, announcements (publish, correct, withdraw), `POST /sos/{id}/release`, `POST /sos/{id}/close`, `POST /ops/accounts/{id}/approve` and assets writes on a public server answer 403 `"Demo moderators can only direct demo teams."` (and are audited). All GET routes and the demo teams under `/ops` still work |
| PATCH | `/ops/teams/{id}` | Moderator (demo moderator: demo teams only): `color`, `capabilities` (`boat`, `evacuation`, `swimming`, `medical`, `first_aid`, `food_water`), `size` (rescuers on duty, 1-200), `equipment` (up to 20 short items) and `base`. Size and equipment feed the rescue recommendations; when not set they are reported as unknown, never guessed |
| POST | `/ops/teams/{id}/order` | Moderator (demo moderator: demo teams only) sends a team to an SOS, demo person, area or point; a real SOS is accepted for that team and set "en route" on the board (409 if another team has it; demo teams never get real SOS). No route given: straight line ×1.3 at 15 km/h, marked estimated. `as_support: true` (SOS targets only): the team joins an SOS another team already has as support (`support_teams`, history "support_joined", no open support request needed); the primary team keeps it, and the support team's on site / done do not move the SOS |
| POST | `/ops/teams/{id}/recall` | Moderator calls a team back to base; an SOS it had not reached yet goes back on the board ("unable to reach", "recalled by moderator") |
| POST | `/ops/teams/me/status` | A team member reports `on_site` (SOS → arrived), `done` (SOS → completed, with outcome; team returns), `returning` or `available`, optionally with the phone's location |
| GET | `/ops/chat?channel=&after=` | Team members and moderators: messages of one channel (`all`, `team:{id}`, `demo`, `public`), oldest first, max 200; `after` = ISO time of the last message seen. A member reads `all` and their own team; the demo moderator only `demo` (which also shows automatic "Reached ..." / "Returning to base" messages from the demo teams in the last 2 hours, never stored); a real moderator any |
| POST | `/ops/chat` | `{channel, text}` (1-1,000 chars) → the message (201). Same rights as reading. `public` (real moderator) publishes an announcement (title = first 60 chars, level info, all districts; official-warning claims refused with 422) and echoes into `all` |
| GET | `/ops/recommendations?group_id=` | Moderator: free teams ranked for one group of people (capability fit, travel time, capacity, care, reach for urgency), each with reasons and warnings; route safety is always `unverified`. Busy teams listed with the reason. See `docs/RESCUE_ASSIGNMENTS_API.md` |
| POST | `/ops/assignments` | Moderator assigns one free team to one group → `assigned` (201). The database refuses a second active assignment for the same team or group (409). The team is notified once |
| POST | `/ops/assignments/{id}/accept` · `/reject` · `/complete` | The assigned team's members: `assigned` → `accepted` (team moves, SOS en route) / `rejected` (group unassigned again) / `accepted` → `rescued` (SOS completed). A moderator may record `complete` with a note saying how the team confirmed |
| POST | `/ops/assignments/{id}/cancel` · `/reassign` | Moderator: cancel (an accepted mission recalls the team and reopens the SOS), or cancel and assign another team (`replaces` / `replaced_by`) |
| GET | `/ops/assignments`, `/ops/assignments/mine`, `/ops/assignments/{id}` | Moderators: all; team members: their own team's. Each has its full history (who, when, why) |
| GET | `/ops/notifications?unread=` · POST `/ops/notifications/{id}/read` | Team: new / cancelled assignments. Moderators: accepted / rejected / rescued. One per assignment, event and recipient |
| PUT | `/ops/demo-world` | Real admin only: `{"enabled": bool}` switches the simulated demo people and demo teams on or off |
| GET | `/ops/state?since=` | Team members and moderators: the one shared picture (teams with live positions, real SOS + demo people with details per viewer rights, area coverage, suggestions, counts). `since` = last `version` → 304 when nothing changed. An SOS without GPS is drawn at its upazila (else district) centre, marked approximate |
| GET | `/ops/public?since=` | Anyone: teams, area coverage and counts (real and demo apart) only, for the public live map. No people, no personal data; a real team at or heading to an SOS is shown at the upazila centre, not the person's point |
| POST | `/auth/logout` | End this login |
| GET | `/auth/me` | The logged-in user |
| DELETE | `/auth/me` | Delete the account, its saved location and all its logins |
| PUT | `/auth/me/location` | Save the user's place: `{"location": <GeoJSON Point>, "label": "Home"}`. Must be inside Bangladesh |
| DELETE | `/auth/me/location` | Remove the saved place |
| GET | `/auth/me/report?target_date=` | Flood report for the saved place (default day: today, UTC) |

Every route except register and login needs the header `Authorization: Bearer <token>`; without a valid token
the answer is **401**.

The report combines what the backend already knows for that point: the district, the stored forecast for the
district on that day (`forecast_status` is `available` or `no_forecast_for_this_day`; another day's forecast is
never used in its place), the observed flood history and modelled hazard of the ~90 m cell under the point, and
the registered assets within 25 km, nearest first.

How the login is protected:

- **Passwords are never stored.** Only a scrypt hash is (slow and memory-hungry on purpose, with a random salt
  per user; Python standard library, no extra dependency).
- **Login tokens are random (256 bits) and only their SHA-256 hash is stored**, so a leaked database gives no
  working logins. MongoDB deletes expired logins by itself.
- **Wrong email and wrong password give the same 401 answer**, and take the same time.
- **After 5 wrong passwords for one email within 15 minutes** further logins for it answer **429** until the
  15 minutes have passed.
- **A user can only read their own profile, location and report.**

Not covered yet: no email is sent (no address check, no password reset); no general rate limiting.

### Roles and admin

Every account has a role: `user` (default), `rescuer` or `admin`. A new account is always a `user`, whatever
the request says.

| Method | Endpoint | Who | Purpose |
| --- | --- | --- | --- |
| GET | `/admin/users?limit=` | admin | All accounts (no password data) |
| PATCH | `/admin/users/{user_id}/role` | admin | Set `{"role": "user" \| "rescuer" \| "admin"}`. An admin cannot change their own role |

The first admin is made on a developer's machine, straight in the database:
`python scripts/set_role.py someone@example.org admin` (the person registers first).

**Admin Control Centre** (`app/modules/admin`, guide section J2): permission-checked overview, analytics, data
sources, ingestion runs, system health, account suspension, administrative announcements (never official warnings)
and an append-only audit log (`admin_audit`). The admin area reads the science; it has no route that changes a
prediction, an observation or the model.

**Local test accounts for the portal's browser tests** (rescue board, two teams):
`scripts/seed_local_test_accounts.py` creates one admin and two rescuers in "Local Test Team A" and "Local Test Team B"
through the normal API (passwords hashed as for real users). It refuses to run unless the database and the API are both
on this computer, reads every email and password from the environment (`E2E_ADMIN_*`, `E2E_RESCUER_*`, `E2E_RESCUER2_*`,
kept in the git-ignored `Frontend/.env.e2e.local`) and changes nothing when run again. Usage is in the script's header.

On the public server (`PUBLIC_READ_ONLY=true`) creating, changing and deleting **assets** needs an admin
login; ingestion runs, new predictions, weather records and saved locations stay switched off there.

### Rescue requests and the shared rescue board

Since 18 November 2026. Full rules: [docs/RESCUE_COORDINATION_SPEC.md](docs/RESCUE_COORDINATION_SPEC.md); why it
is built this way: [docs/decisions/ADR-001-shared-rescue-board.md](docs/decisions/ADR-001-shared-rescue-board.md).

| Method | Endpoint | Who | Purpose |
| --- | --- | --- | --- |
| POST | `/sos` | anyone | Send a request: `client_id`, `needs`, `people`, `serious_injury`, `vulnerable`, a GPS `location` **or** a typed `place`, optional `quick_answers`, `note`, `contact_name`, `contact_phone`. `quick_answers` holds up to five answers, each `yes`, `no` or `unsure` (`water_entering`, `water_rising`, `trapped`, `injured`, `needs_evacuation_help`); a question left out stays unanswered and is never guessed. Stored exactly as given, apart from the AI summary, notes, priority and assignment, and **not an input to priority** (the triage rules are unchanged). Rescuers and moderators see `quick_answers` and `ai_summary` (`status` `ready` or `unavailable`, `text`, `model`, `ai_generated`) on `GET /sos` and in `/ops/state`; the sender's status never includes them. 201 with a receipt and a `reference` (`RK-XXXXXX`); the same `client_id` again gives 200 and stores nothing new |
| GET | `/sos/status/{client_id}` | the sender | Status, history (with team names) and the team's message |
| POST | `/sos/status/{client_id}/cancel` | the sender | "I no longer need help" |
| GET | `/sos/mine` | logged-in user | Requests sent while logged in |
| GET | `/sos?status=&district_pcode=&mine=&limit=` | rescuer, admin | The shared board: open requests (or one status), untaken first |
| POST | `/sos/{id}/accept` | a rescuer in a team | Become the primary team; 409 if another team was first |
| POST | `/sos/{id}/progress` | the primary team | `en_route`, `arrived`, `in_progress`, `completed` (with `outcome`) |
| POST | `/sos/{id}/release` | the primary team, admin | Back to the board with a reason (`unable_to_reach`, `lacks_resources`, `other`) |
| POST | `/sos/{id}/support-request`, `/sos/{id}/support` | primary team / another team | Ask for and join as a support team |
| POST | `/sos/{id}/close` | admin | Close a duplicate or false request |
| GET, POST | `/admin/teams` | admin | List and create rescue teams (name + organisation) |
| PATCH | `/admin/users/{user_id}/team` | admin | Put an account in a team (`{"team_id": ...}` or `null`) |

How it is built:

- **No login is needed to ask for help.** The phone makes a random `client_id` when the request is first
  saved and sends it unchanged on every retry. That makes retries safe (a phone with a bad connection may send
  the same request several times) and it is also the sender's private key for reading the status. Only its
  SHA-256 hash is stored. Requests queued by the previous portal (one `need`, no `location_source`) are still
  accepted; their location source stays unknown instead of being guessed.
- **A request without GPS is allowed.** The person chooses the district and describes the place (village, area,
  landmark...). No coordinates are made up from a place name; `location` stays `null`.
- **One primary team per request.** Teams (`rescue_teams`: name, organisation) are created by an admin, who also
  puts each rescuer account into a team. Accepting is one atomic MongoDB update whose filter requires the
  status `available`: when two teams press at the same moment exactly one wins, the other gets 409 (tested with
  8 parallel accepts). Every later step also requires the expected status and the primary team in the filter.
- **Statuses:** `available` → `accepted` → `en_route` → `arrived` → (`in_progress` →) `completed`; or
  `cancelled` (by the sender, or closed by an admin). Steps cannot be skipped, so "on its way" always means the
  team confirmed it. "Unable to reach" and "released" are reasons recorded in the history: the request goes back
  to `available` at once instead of waiting on a team that gave up. An admin can release a stuck request.
- **Support:** the primary team can ask for support; another team can join as support without taking over.
- **Privacy:** the sender's view holds no personal details (only team names). On the board every rescuer sees
  what is needed to judge the request (needs, people, injury, place, location); **contact name and phone only go
  to the primary team, support teams and admins.** The acting account is stored in the history but never sent
  to the sender.
- **Flood protection:** at most 10 new requests per internet address per hour (the address is stored hashed
  and deleted after an hour). Retries are not counted. The address is the one Cloudflare (in front of Render)
  reports in `CF-Connecting-IP`; `X-Forwarded-For` is ignored because Render keeps whatever the visitor writes
  there, and a live test on 15 November 2026 showed that faking it skipped the limit (fixed the same day).
- A GPS point must be inside Bangladesh; the district is filled in from it.
- **Readable place names** (`GET /geospatial/place-name`, and `area_name` on board items): the upazila and
  district containing a GPS point, looked up on this server from `data/boundaries/bangladesh_upazilas.geojson`
  (507 upazilas, HDX COD-AB v03 — the same BBS / OCHA release as the districts, CC BY-IGO; the answer includes
  `upazila_pcode`). No outside geocoding service is used. `scripts/build_map_geography.py` rebuilds this file and
  the portal's map geography from one archive.

Not covered: requests are kept until someone deletes them (no retention period is set), there is no SMS or
push notification to teams (they must look at the board), and nothing verifies that a request is genuine.

### One scenario for every screen (demo / live)

`Backend/app/modules/scenario/` gives every screen the same picture: the day, each district's flood level and
chance, alerts, and (demo) satellite passes, rain, river flow and facility estimates. Home, the flood map, Warnings,
the district report and the rescue panel all read it, so they always agree for a given day and district.

| Method | Endpoint | Purpose |
| --- | --- | --- |
| GET | `/scenario` | Mode (`demo` / `live`), the scenario's `today`, and every day of the week (today −2 … +5) with each district's `level` and the day's `counts` |
| GET | `/scenario/day?day=YYYY-MM-DD` | One day: the same rows and counts, plus `alerts`, and in demo mode `satellite`, `rain` and `facilities` |
| GET | `/scenario/rivers` | Daily river flow for the followed river sites (demo only; empty in live mode) |
| GET | `/scenario/shelters` | Demo shelters near each demo rescue area (`demo: true`, name in English and Bangla, capacity, status); empty in live mode |

- **Three levels** (`scenario/levels.py`, mirrored by `Frontend/src/lib/levels.ts`): `low` "Low risk", `get_ready`
  "Get ready", `danger` "Danger", plus `no_data`. They are the model's own `none` / `watch` / `alert` (cut-offs
  0.1818 and 0.375). Low risk is never called "safe".
- **One switch**: demo mode is on when the demo world is on (`DEMO_WORLD_ENABLED` and the moderator's switch).
  Demo = a fixed, labelled **simulated monsoon day, 14 July 2026** (`scenario/clock.py`); every answer says
  `"simulated": true`. Live = today in Bangladesh from the real model's stored predictions; nothing simulated is
  mixed in. The real `/predictions` and `/alerts` endpoints are unchanged.
- **Observed satellite never comes from the future**: on a forecast day the latest pass is still the one on or before
  the scenario's today.
- **Rescue demo world follows the levels**: simulated people are in the six districts the scenario puts most in
  danger on its day (more people where the chance is higher); each rescue area carries its district's
  `flood_level` and `flood_chance`.
- **Offline copy**: `Frontend/scripts/build_snapshot.py --scenario-only` saves the demo week to
  `Frontend/src/data/scenario_snapshot.json`; the portal uses it only when the backend cannot be reached.
- **People, not requests**: rescue counts carry `people_waiting` (`{real, demo}`, the sum of `people` on requests no
  team has taken yet). An area's `waiting` counts only people still waiting; people with a team coming are in
  `being_helped`.
- **Suggestions ask one question**: `reason_en` / `reason_bn` read like "Sunamganj Sadar: 18 people, no team. Send
  Jaago Boat 1 (66.4 km, has food and water)?".
- **Demo notes match their flags**: a demo person's note ("Family on the roof, need a boat.") sets the needs and
  "water rising" that decide the priority, so the words and the priority badge agree.
- Answers over 2 KB are gzip-compressed (the week is ~190 KB of JSON, ~11 KB sent).

### Operations intelligence (rescue plans for moderators)

Read-only decision support for one help request. `app/modules/operations/intelligence.py`. It never assigns or sends a team; dispatch stays on `POST /ops/assignments` and `POST /ops/teams/{id}/order`.

- `GET /api/v1/ops/intelligence?group_id=` returns the situation assessment (each fact marked `reported`, `verified`, `estimated` or `unknown`), every team with availability and travel, and up to three plans (A, B, C, best score first) with routes, pros, cons, risks and contingencies. Fewer plans, or none with a `no_plan` reason, when there are not enough feasible teams.
- `POST /api/v1/ops/intelligence/ask` with `{group_id, question, lang: "en"|"bn"}` asks Groq about those calculated results. Phone numbers and emails are removed from the question, the context carries no contact details, and an answer with numbers that are not in the context or with a road-safety claim is discarded. Returns `{source: "ai"|"unavailable", text, reason}`; without `GROQ_API_KEY` it answers `not_configured` and everything else keeps working.
- Both endpoints are moderator-only. A demo moderator gets 403 for a real request.
- Roads come from OSRM (with alternatives) for the six nearest free teams when `OPS_ROAD_ROUTING` is on. If OSRM has no answer the distance is marked estimated and no route geometry is returned. No boat routes are computed and no road is called safe. ETAs use the existing 15 km/h flood planning speed; the dry-road time is reported separately.
- Suitability score (0-100) is a fixed weighted sum, not a chance of success: capability 30, response time 25, care for vulnerable people 10, capacity 10, route confidence 10, backup 10, ease of coordination 5, multiplied by a reach factor when the first team would arrive after the waiting limit for the priority. Weights are in `WEIGHTS`.
- Tests: `tests/test_ops_intelligence.py`.

### Official government data (FFWC river levels, DDM shelters)

Both are read at runtime from public pages and cached in memory. Nothing is committed to the repository or stored in the database, and neither feeds the flood model.

- `GET /api/v1/hydro/ffwc/levels` (`app/modules/hydro/ffwc_live.py`): station water levels, FFWC danger levels and, when FFWC publishes them, its five-day station forecasts, from the public tables on `old.ffwc.gov.bd`. Cached 30 minutes; a failed refresh serves the last good copy with `served_from_cache: true`. `0.00` and `-` are missing values. `status` is `stale` when the table is more than a day old. Switch off with `FFWC_PUBLIC_TABLES=false`.
- `GET /api/v1/geospatial/shelters/official[?lat=&lng=&limit=]` (`app/modules/geospatial/official_shelters.py`): shelter records from DDM AWARE. With coordinates: the nearest records with DDM's published contact. Without: all records for the map, no contacts. Cached 24 hours. Records that say "under construction" are flagged. DDM's facility/accessibility flags are 0 on every record and are not exposed. DDM states no reuse licence; switch off with `DDM_SHELTERS_ENABLED=false`.
- The real-time FFWC API (`api.ffwc.gov.bd`) is **not** used: it needs registration (api.support@bwdb.gov.bd), and its documentation is only issued after registering. Station coordinates depend on it.
- National river lines for the flood map are a static frontend file (`Frontend/public/geo/rivers-national-osm.json`, OpenStreetMap, ODbL), rebuilt with `scripts/build_national_rivers.py`.

### Rescue Command centre (moderator mode, shared live map)

One shared picture for NGOs and volunteer teams (design: `docs/superpowers/specs/2026-12-07-rescue-command-centre-design.md`):

- **Moderator** (stored role `admin`, shown as "Moderator"): the Command centre on `/rescue` — every team and every person in need on one live map, areas coloured red (needs help), amber (help coming), green (covered) or purple (too many teams), one-click "Send" / "Recall", the **Rescue ops** panel (replaces the moderator chat; see below), approval of new volunteers, and a small "More" menu (Facilities, close a fake SOS). The old admin panel is gone.
- **Team member** (active rescuer in a team): the same map with their own order and big status buttons (On site, Done, Returning, I'm here), and the team chat. A team's status moves its linked SOS on the board. The rescue-team mobile app answers assignments through `/ops/assignments/*` (`docs/RESCUE_ASSIGNMENTS_API.md`).
- **Rescue ops panel** (moderators): A overview (unassigned groups, assigned, accepted, rescued in 24 h, free and busy teams), B victim groups (unassigned / assigned / all), C AI recommendations for the chosen group (ranked free teams with score, rescuers, capabilities, equipment, road distance and time, route preview, reasons and warnings, Assign), D active missions (team, group, status, times, Cancel / Reassign / Record rescue, full history) and the last day's closed ones. Lifecycle assigned → accepted → rescued (or rejected / cancelled, reassignment = cancel + new), every step checked by the backend with who and when; one active assignment per team and per group is enforced by unique indexes; one notification per assignment, event and recipient. On the map, groups and teams with an assignment are muted and linked by the team's colour; unassigned groups and free teams stay strong.
- **Rescue panel only**: `/rescue` is for rescue teams and moderators. Visitors see one **Rescue login** button (one click, no password; it enters as the demo moderator) and the folded-away email sign-in. "Live missions" is no longer in the main menu; the header shows "Rescue login" (logged out) or "Rescue panel" in the account menu (staff). Inside, the panels are **Moderator panel** (moderators) or **My team** (rescue teams), **Live missions map** (every team and mission, read-only) and **SOS board**. `GET /ops/public` is still served (aggregated, no personal data) but the portal no longer shows it to visitors.
- **The map** (all panels): opens on the whole of Bangladesh, each division softly coloured with district borders and names (division names when zoomed out, district names closer in, a red/amber dot by a district with a high flood forecast). Click a district: the map flies there, darkens everything outside it, draws and names its upazilas and keeps the view on it (breadcrumb "Bangladesh › Sylhet › Sunamganj", Esc or "All Bangladesh" to go back). Own zoom buttons, "whole country", "show all activity here", plus two switches: **distance lines** (each waiting person to the nearest team that may go, with km) and **route safety**.
- **Route safety (simulated)**: flood zones drawn from our district forecast and from where people are waiting (more and more "blocked" zones where the forecast is high; same zones for every viewer on the same day). Every team route, the send preview and a selected person's road route from the nearest team are coloured stretch by stretch: blue "no forecast flood zone (unverified)", amber risky (water likely), red blocked (road likely under water). A route is never called safe. The send card says how many km are affected and whether the team has a boat. Labelled "simulated from our flood forecast" wherever shown; there is no live road-closure data.
- **Team list**: grouped by status or by organisation, each team with the district it is in now and, while a district is focused, its distance from it (nearest first).
- **One-click demo Moderator**: directs only demo teams and demo people, sees no personal details of real requests, cannot touch real accounts or teams.
- **Everything stays in sync**: the SOS board, My team, the Moderator panel and the Live missions map read the same `GET /ops/state` (or `/ops/public`) snapshot, polled every 5 s with a `version` (`304` when nothing changed); after any own action the page refreshes at once.
- **Demo world** (`DEMO_WORLD_ENABLED`, default on): 8 demo teams (with size, equipment and capabilities) and simulated people, the same for every viewer. Demo teams stay at base until a moderator assigns them (`DEMO_TEAMS_SELF_DISPATCH=true` brings back self-dispatch); they accept about 20 s after an assignment and confirm the rescue 4 min after arriving. People and team bases are in the districts the scenario marks as danger on its simulated day (see "One scenario for every screen"). Demo teams never count as help for real people.
- **AI-assisted scoring** (not a trained model): area need = people waiting weighted by priority (critical 5, urgent 3, standard 1), ×1.5 for children / elderly / pregnant / disability, raised by the district's flood forecast; help = teams on site (1.0) and on the way (0.6, less when far). Area suggestions pick the nearest capable free team by straight-line distance ×1.3 at 15 km/h. **Group recommendations** (`GET /ops/recommendations`): score = (40 capability fit + 35 travel time + 15 capacity at 3 people per rescuer + 10 care for vulnerable people) × reach, where reach falls from 1 to 0.4 once the travel time passes the group's limit (critical 60 min, urgent 120, standard 180); road distances from OSRM when it answers, else straight line ×1.3 marked estimated. Reasons and warnings in English and Bangla. The moderator always decides; choosing a lower-ranked team is recorded as an override.

## 7. Try the API without writing code

1. Start the backend and open http://127.0.0.1:8000/docs.
2. Expand an endpoint, click **Try it out**, paste a body, click **Execute**.

The places below are real; the asset values are examples.

### Example A: Create an asset

`POST /api/v1/assets`:

```json
{
  "name": "Dhaka Medical College Hospital",
  "asset_type": "hospital",
  "location": {"type": "Point", "coordinates": [90.3976, 23.7258]},
  "criticality": "critical",
  "occupancy": 4000,
  "replacement_value_bdt": 25000000000
}
```

The response adds `id`, `created_at`, `updated_at` and `"district": {"pcode": "BD3026", "name": "Dhaka", "division": "Dhaka"}`.

### Example B: Flood history at a place

`POST /api/v1/geospatial/flood/check` with a haor point in Sunamganj:

```json
{"point": {"type": "Point", "coordinates": [91.1428, 24.8474]}}
```

Result: Sunamganj, rank 1 of 64 districts; the ~90 m cell was observed in 7 events and flooded in all 7; the
modelled 10-year river flood depth is "1 to 3 m".

### Example C: Assets near a point

`GET /api/v1/assets/near?lng=90.4106&lat=23.7058&max_distance_m=3000` (Sadarghat) returns assets within 3 km,
nearest first, with WGS84 distances (Dhaka Medical College Hospital: 2581.5 m).

### Example E: Ingest the 2022 Sunamganj flood rain and river data

`POST /api/v1/ingestion/runs`:

```json
{"kind": "rain_history", "start_date": "2022-06-13", "end_date": "2022-06-20", "site_ids": ["district-BD6090"]}
```

Then `{"kind": "river_history", "start_date": "2022-06-10", "end_date": "2022-06-25", "site_ids": ["surma-sunamganj"]}`.
Check `GET /api/v1/ingestion/runs` until `status` is `completed`, then
`GET /api/v1/ingestion/rain?site_id=district-BD6090&start_date=2022-06-13&end_date=2022-06-20` → about 515 mm in
8 days (104 mm on 17 June), and the Surma rising from about 890 to 1,737 m³/s on 18 June.

### Example F: Sunamganj's 2022 floods seen by satellite

`GET /api/v1/geospatial/flood/districts/BD6090/satellite-observations?start_date=2022-05-01&end_date=2022-07-31`

One entry per Sentinel-1 pass that saw at least half the district. `flooded_share` rises from about 1 % to
**58.6 % on 23 May** (`flooded: true`), stays high through June (30.7 % on 18 June, the day after ERA5's 104 mm
rain) and is back near 0.5 % by 29 July (`flooded: false`). Add `min_observed_share=0.05` to also see passes that
saw only part of the district; those carry `flooded: null` (unknown, not dry).

### Example D: Check whether a point is inside an area

`POST /api/v1/geospatial/spatial-analysis/point-in-polygon`:

```json
{
  "point": {"type": "Point", "coordinates": [90.376, 23.7465]},
  "polygon": {"type": "Polygon", "coordinates": [[[90.35, 23.73], [90.4, 23.73], [90.4, 23.78], [90.35, 23.78], [90.35, 23.73]]]}
}
```

→ `{"covered": true, "strictly_inside": true, "on_boundary": false, "relationship": "inside"}`. This rectangle
is fictional: the response describes geometry only.

| Point position | `covered` | `strictly_inside` | `on_boundary` | `relationship` |
| --- | --- | --- | --- | --- |
| Inside | true | true | false | `inside` |
| On a boundary | true | false | true | `boundary` |
| Outside, or inside a hole | false | false | false | `outside` |

## 8. Coordinate and validation rules

### Coordinate order

GeoJSON uses `[longitude, latitude]`, e.g. `[90.376, 23.7465]`. Location and weather creation requests use
separate named `latitude` and `longitude` fields.

### Geometry rules

- Longitude −180 to 180, latitude −90 to 90; a Point has exactly two values.
- Polygon rings: at least four positions, closed (first = last); the first ring is the outer boundary, the rest
  are holes. Self-intersecting ("bow tie") polygons are rejected with 422.
- MultiPolygon, MultiPoint: at least one member. LineString: at least two positions.
- Feature geometry is chosen by its `"type"` (Point, MultiPoint, LineString, Polygon, MultiPolygon).

### Asset rules

`asset_type`: hospital, clinic, school, flood_shelter, power_substation, water_treatment, telecom_tower,
warehouse, factory, office, residential, road_bridge, other. `criticality`: low, medium (default), high, critical.
`occupancy` (people) and `replacement_value_bdt` must be ≥ 0. Locations outside Bangladesh are rejected.

### Weather input rules

| Field | Validation |
| --- | --- |
| `location_name` | 2–100 characters |
| `latitude` / `longitude` | −90 to 90 / −180 to 180 |
| `rainfall_mm` | Zero or greater |
| `temperature_c` | −90 to 65 |
| `humidity_percent` | 0–100 |
| `source` | Optional; defaults to `manual`; maximum 100 characters |

**Weather limitations:** `observed_at` is set by the server when the record is created (UTC); the request cannot
give the real observation time. `rainfall_mm` has no accumulation window (hourly? daily?). Both must be fixed
before these records are used as a modelling dataset.

### Why two geometry libraries (and MongoDB) measure differently

**Shapely** works on flat x/y numbers: containment, validity, nearest points. **GeographicLib** measures distances
on the WGS84 ellipsoid; every distance this API reports in metres comes from it. Shapely distances on
longitude/latitude are in degrees and are never reported as metres. For "nearest" searches, longitudes are scaled
by cos(latitude) first (verified within 0.09 m in Dhaka). **MongoDB** `$geoNear` measures on a simple sphere; it
only selects and orders assets, and the reported distance is recomputed with GeographicLib.

## 9. Data sources, licenses and limitations

Each data folder has its own README with sources, changes and limitations.

| Data | Source | License |
| --- | --- | --- |
| Dhaka District and 64 district boundaries | Bangladesh Bureau of Statistics and UN OCHA, via HDX (COD-AB v03) | CC BY-IGO |
| Dhaka rivers, canals, drains | OpenStreetMap contributors (HOT export, 2026-11-04) | ODbL |
| Hospitals, clinics and flood/cyclone shelters (3,162 assets) | OpenStreetMap contributors (HOT exports on HDX, snapshot 2026-11-04); not checked on the ground, see `data/assets/README.md` | ODbL |
| Observed flood water, 10 events 2016–2024 | UNOSAT (United Nations Satellite Centre) | CC BY-SA |
| Modelled river-flood hazard (10- and 100-year), permanent water | JRC GloFAS v2.1.2, © European Union | CC BY 4.0 / ODbL |
| Historical rain | ERA5 reanalysis (ECMWF, Copernicus C3S) via Open-Meteo | CC BY 4.0 (Open-Meteo) |
| River discharge (history and forecast) | GloFAS (Copernicus EMS) via Open-Meteo | CC BY 4.0 (Open-Meteo) |
| Forecast rain | GFS (NOAA NCEP) via Open-Meteo | CC BY 4.0 (Open-Meteo) |
| Satellite flood observations per Sentinel-1 pass, Apr–Nov 2016–2026 | Copernicus EMS Global Flood Monitoring (GFM) | CEMS-FLOODS licence (free, attribution; not a flood warning) |

API responses carry `attribution` and `limitations`; frontends must show the attribution.

**Main limitations:**

- Satellite radar **misses standing water in built-up areas**, so city waterlogging is largely missed.
- `not_observed` means no satellite looked at a place in that event — it does **not** mean dry.
- The JRC model **ignores flood embankments** (protected areas such as central Dhaka are overstated) and models
  river floods only, not rainfall waterlogging.
- **Seasonal wetlands** (haors, beels) are counted as flood water alongside damaging floods.
- Drains in Dhaka are very incompletely mapped; waterway distances exist only inside Dhaka District.
- Flood results describe a ~90 m grid cell, not an exact spot.
- GFM satellite passes come every few days and usually see only part of a district; **8 districts** (hill
  districts, Sundarbans, Gazipur) are never seen well enough to be labelled. See `data/labels/README.md`.

### Ingestion: what is stored, and the call budget

Every value records its site, real date or valid time, unit, accumulation window (`24 h total, 00:00-24:00 UTC`,
`daily mean discharge`, or `1 h, the hour ending at valid_time`), source, the data-grid point it came from
(`grid_location`), fetch time and run id. Re-running replaces values instead of duplicating them; values the
source does not have are stored with `missing: true`. ERA5 arrives about 5 days late, so `rain_history` cannot end
in the last 6 days.

Open-Meteo's free tier allows < 5,000 calls per hour and < 10,000 per day for non-commercial use (it blocks IPs
that exceed it), and one call covers at most 14 days for one location. A run therefore checks
`INGESTION_MAX_CALLS_PER_HOUR` (4,000) and `INGESTION_MAX_CALLS_PER_DAY` (8,000) before every request and **pauses**
(`status: paused_budget`) instead of exceeding them. **Start the same run again later: pieces already stored are
skipped**, so it resumes where it stopped.

Every request is tried **3 times** (waiting 5, 10, 20 s) when Open-Meteo is busy (HTTP 429 / 5xx) **or the
connection fails** (timeout, network down). If it still fails, the run ends as `failed` with a message naming the
cause. Data already stored is kept, so start the same run again later.

If the server stops or restarts during a run, that run is closed as `failed` at the next start (message:
"interrupted"), so it never blocks later runs. Start the same run again to continue.

**Recent rain.** ERA5 is the rain the model learns from, but it is about 5 days late. `rain_recent` stores the
last days from GFS in a separate collection (`rain_recent_daily`). Predictions use ERA5 wherever it exists and
fill only the missing days from GFS. GFS and ERA5 are different products, so those days are less exact.

The 2016–2024 backfill is done: March–November rain for all 64 district sites (1,257 calls per year, 17,600
values per year, spread over two days to stay inside the budget) and river flow for the 9 river sites (about
2,100 calls).

## 10. Errors and troubleshooting

### HTTP errors

| Status | Meaning |
| --- | --- |
| `404` | The requested record (asset, location, observation, district) was not found |
| `422` | Invalid input, invalid polygon, broken JSON, or an asset outside Bangladesh |
| `503` | `/api/v1/health/database`: MongoDB unavailable |

### The server does not start

Almost always the database. Check `Backend/.env` exists and `MONGODB_URI` is correct; with Atlas, that your IP is
allowed in **Network Access** and the password is URL-encoded; with Docker, that the container runs
(`docker ps`). Run the server from `Backend/`, because `.env` is read from the working directory.

### `ModuleNotFoundError`

Activate the virtual environment, run `python -m pip install -r requirements.txt`, and run from `Backend/`.

### Frontend requests blocked by CORS

Allowed by default: `http://localhost:3000` and `http://localhost:5173`. Add other addresses to `CORS_ORIGINS` in
`.env`.

## 11. Testing

```bash
python -m pytest -v
```

Expected: **590 passed** and 1 known failure, `test_api_satellite_observations.py::test_rows_are_valid_shares_in_date_order` (it depends on the daily satellite data). Rescue assignments alone: `python -m pytest tests/test_ops_assignments.py -v` (25 tests: assignment, acceptance, rejection, completion, cancellation, reassignment, duplicate notifications, concurrent assignment, closed requests, sync, team app view, simulated teams).

Tests that store data use a **separate local test MongoDB in Docker**, never Atlas:

```bash
docker run -d --name rokkha-test-mongo --restart unless-stopped -p 127.0.0.1:27018:27017 mongo:8.2
```

`tests/conftest.py` forces the tests onto `mongodb://127.0.0.1:27018` (database `climate_shield_test`), refuses to
run against any Atlas address, starts the container if it is stopped, and empties the collections before each
test. Use another test server with `TEST_MONGODB_URI=mongodb://host:port`.

| Test file | Covers |
| --- | --- |
| `test_api_accounts.py` | Register, log in and out, wrong passwords, home location, report for it, account deletion |
| `test_public_read_only.py` | Read-only mode: changes refused, reading, point checks and accounts still work; browser security headers on every answer |
| `test_api_rescue.py` | Rescue requests (send, retry, follow, cancel), the flood limit (a faked `X-Forwarded-For` does not skip it), roles and admin routes |
| `test_api_rescue_board.py` | The shared rescue board: requests without GPS, several needs, teams, one primary team (8 parallel accepts, exactly one wins), explicit progress, release, support, contact privacy, the sender's status |
| `test_osm_facilities.py` | OpenStreetMap facility selection and the built facility file |
| `test_api_geospatial.py` | Geometry tools, locations, health, CORS |
| `test_api_boundaries.py` | Dhaka boundaries |
| `test_api_waterways.py` | Rivers, canals, nearest waterway |
| `test_api_flood.py` | Flood history, flood grid, district ranking |
| `test_api_assets.py` | Asset create / list / update / delete |
| `test_api_asset_exposure.py` | Asset flood exposure |
| `test_api_assets_mongodb.py` | MongoDB storage, indexes, near / within |
| `test_api_weather_and_locations.py` | Weather and locations in MongoDB |
| `test_api_ingestion.py` | Ingestion: sites, runs, resuming, budget, errors, recorded real Open-Meteo responses |
| `test_api_satellite_observations.py` | GFM flood observations: data file, label rule, Sunamganj 2022, endpoint |
| `test_gfm_label_counting.py` | GFM counting rules on small hand-made rasters (skipped without rasterio) |
| `test_prediction_features.py` | Model inputs, the no-future-data rule, training table rows and time split |
| `test_api_prediction.py` | Prediction and alert API with a test-only model: no model (503), inputs shown, stored, alert levels, assets at risk, recent-rain fallback |
| `test_train_flood_model.py` | Training script: measures, baselines, thresholds, calibration; whole pipeline on a made-up table; the API accepts its files (skipped without scikit-learn) |
| `test_daily_update.py` | Daily chain: refresh data → predict today → alerts → river and rain forecasts; no model; failing data source; a failing forecast does not undo the predictions |

`tests/test_geospatial.py` is an older print-only Shapely demonstration, kept for reference.

## 12. Development roadmap

Planned items are not claims of completed functionality.

| Step | Status |
| --- | --- |
| Reproducible setup: requirements, `.gitignore`, automated tests | Done |
| LineString, MultiPoint, GeoJSON Feature/FeatureCollection support | Done |
| Dhaka and national boundaries; Dhaka rivers and drains | Done |
| Observed flood history and modelled flood hazard (nationwide) | Done |
| Asset management and flood exposure analysis | Done |
| MongoDB persistence, geospatial indexes and queries | Done |
| Environmental-data ingestion (ERA5 rain, GloFAS river flow, GFS forecast) with real times, units and provenance | Done |
| Scheduled automatic ingestion | Planned (Celery/Redis only if justified) |
| Flood labels: satellite flood observations per district (Copernicus GFM) and label rule | Done |
| Model inputs, training table, time split | Done |
| Rain and river backfill 2016–2024 | Done |
| Prediction API and alerts with assets at risk | Done |
| Training and evaluation script; recent rain; daily update script | Done |
| Train the real model and publish its measured results | Done (section 13) |
| Improve the model on new floods | Tried once (neighbour inputs): no gain, not adopted. Open: upstream and cross-border rain and river data |
| New satellite passes for live use (fetched by the daily update) | Done |
| Check the model on 2025, a year never used so far | Done (section 13) |
| Check on 2026 (kept untouched for the next model change) | Data stored 12 Nov 2026 (rain 1 Mar–5 Nov, river 15 Feb–10 Nov, satellite passes); **not measured yet on purpose** |
| User accounts and login, with a flood report for the user's saved location | Done (`/auth`) |
| Roles (admin, rescue), protecting asset and ingestion endpoints | Done (`/admin`, `/sos`; read-only guard on the hosted server) |
| General rate limiting for all endpoints | Planned, before wide public use |

## 13. The flood model: design and measured results

A model is trained (`xgb-2026-11-11-60d30b1a`, 11 November 2026). The full report, written by the training
script, is [data/models/README.md](data/models/README.md). The main numbers, measured **once** on 2023–2024
(4,783 district-days with 109 observed floods; years the model never saw):

| | PR-AUC | Floods caught | Floods missed | False alarms |
| --- | --- | --- | --- | --- |
| **Model**, `watch` level (probability ≥ 0.18) | 0.460 | 68 of 109 | 41 | 127 |
| **Model**, `alert` level (probability ≥ 0.375) | 0.460 | 46 of 109 | 63 | 31 |
| Baseline: same as the latest satellite pass | 0.420 | 51 of 109 | 58 | 58 |
| Baseline: usual flood rate of the district and month | 0.170 | 26 of 109 | 83 | 98 |
| Model without the satellite inputs (rain and river only) | 0.249 | | | |

PR-AUC measures how well flood days are ranked above other days (1 = perfect; random ≈ 0.023, the flood rate).

What these numbers say, including the weak points:

- The model is **better than both baselines, by a modest margin** over "same as the latest satellite pass"
  (0.460 against 0.420). Most of its skill comes from the latest satellite passes: a flood that is already
  visible usually continues.
- **New floods are hard.** On days where the latest pass saw no flood (58 floods), the `watch` level caught 18
  and missed 40. The persistence baseline catches none of these, but 18 of 58 is still low.
- The `watch` level was chosen to catch 80 % of floods in 2022; on the test years it caught **62 %**.
- **High probabilities are too confident.** Days given 80–100 % flooded 81 % of the time; days given 60–80 %
  flooded 62 % of the time. Alert messages therefore never state more than "more than 95%".
- **Places differ.** With a whole division held out of training, the score ranges from 0.72 (Sylhet) to about
  0.10–0.12 (Rajshahi, Barishal); Khulna and Rangpur had too few floods to score.
- **Live use can be weaker than the test.** Today's prediction uses the newest satellite passes (the daily
  update fetches them), but a district is passed only every few days, and the last 5 days of rain come from GFS
  instead of ERA5. If the satellite archive cannot be reached, the model works from older passes or from rain
  and river only (compare the 0.249 row).
- **Newer satellite passes come from newer GFM versions.** The model learned from GFM v3.1.0 maps; passes of
  2025–2026 are v4.x. Whether that changes the flooded shares has not been measured yet.

### Second check: 2025, a year never used for anything

After training, the delivered model was measured, unchanged, on 2025 (2,485 district-days, 83 observed floods)
with `python scripts/check_flood_model.py --first-year 2025 --last-year 2025`. Full report:
[data/models/CHECK_2025.md](data/models/CHECK_2025.md).

| 2025 | PR-AUC | Floods caught | Floods missed | False alarms |
| --- | --- | --- | --- | --- |
| **Model**, `watch` level | 0.569 | 54 of 83 | 29 | 68 |
| **Model**, `alert` level | 0.569 | 38 of 83 | 45 | 13 |
| Baseline: same as the latest satellite pass | 0.499 | 45 of 83 | 38 | 38 |
| Baseline: usual flood rate of the district and month | 0.213 | 16 of 83 | 67 | 41 |

- The model beat both baselines again, in a second, independent period. At the `alert` level 3 of 4 flagged
  days really flooded.
- **New floods stayed hard:** of 38 floods not already visible at the latest pass, the `watch` level caught 10.
- 2025 was a year with more floods than 2023–2024; scores differ from year to year, so neither number is "the"
  accuracy.

### An improvement that was tried and not kept

To catch more new floods, extra inputs were tried: rain and satellite-observed flooding in the 5 nearest
districts, the change between the last two passes, more rain windows, and the flow of all 9 river sites. They
were compared by leaving out one year at a time within 2016–2022 only. The best set (neighbour rain and
flooding) gained about 0.01 PR-AUC and was better in only 4 of 7 years. Trained the same way as the delivered
model and measured on 2025, it scored **0.496 against 0.569** for the delivered model, so it was **not adopted**.
The likely reason new floods are hard: they are driven by rain and river flow upstream, much of it outside
Bangladesh, which these inputs do not cover.

The design, fixed and tested before training:

| Part | Design |
| --- | --- |
| What is predicted | For a district and a day: the probability that a Sentinel-1 pass would observe flooding (Copernicus GFM, unusual water on ≥ 10 % of the visible land) |
| Issue time | 00:00 UTC of the target day, with data **through the day before** |
| Labels | `data/labels/district_flood_observations.json`: 632 flood and about 20,500 no-flood passes, 56 districts |
| Inputs | Rain totals over 1, 3, 7, 14, 30 days (ERA5); river flow level and change at the nearest river site (GloFAS); modelled hazard share (JRC); the latest satellite pass within 30 days; month |
| No leakage | One function (`app/modules/prediction/features.py`) builds the inputs for training **and** for live prediction and ignores every value dated on or after the target day (tested) |
| Split by time | Train 2016–2021, validation 2022, **test 2023–2024**, whole years |
| Split by place | A second check holding out one whole division at a time |
| Baselines | "Same as the latest satellite pass" and "usual flood rate of this district and month" |
| Measures | Precision, recall, F1, PR-AUC, Brier score, calibration, false alarms and missed floods, each with its definition |
| Not predictable | 8 districts the satellites cannot observe (`status: unsupported`) |

Rebuild the training table: `python scripts/build_training_table.py`
(reads the database named in `.env`, writes `data/ml/training_table.csv`; see `data/ml/README.md`).

Train and evaluate: `python scripts/train_flood_model.py` (needs `requirements-dev.txt`). It tries a small set of
XGBoost settings, keeps the best on 2022, calibrates the probabilities on 2022, chooses the thresholds on 2022
(`alert`: best balance of caught floods and false alarms; `watch`: catches at least 80 % of observed floods), and
only then measures everything once on 2023–2024, next to the two baselines, the onset days (where the latest
satellite pass saw no flood), a model without satellite inputs, and held-out divisions. The report is written to
`data/models/README.md`.

**Daily use.** With the backend running: `python scripts/daily_update.py` refreshes river flow, ERA5 rain and
recent rain, fetches the newest satellite passes (Copernicus GFM, this month and the last), predicts today and
prints the alerts. Then, for the map, it stores the **GloFAS river-flow forecast** (today + 6 days, 9 river sites)
and the **GFS hourly rain forecast** (4 days from 00:00 UTC, so the 72 hours after a morning run are covered, 64
district sites). These two forecast steps run after the predictions and are best effort: if one fails the update
still succeeds and says "NOT refreshed". Rain-forecast fetches older than 3 days are deleted after each new fetch,
so the collection stays small. In total about 310 Open-Meteo calls a day (free limit 10,000). To run it every
morning, add the cron line shown at the top of the script.

**Running it automatically.** `.github/workflows/daily-update.yml` runs the same script every day at 03:30 UTC
(09:30 in Bangladesh) on a GitHub machine: it starts a copy of the backend there, runs the update, and the
results (rain, river flow, today's predictions) land in MongoDB Atlas, where the hosted backend reads them.
One-time setup: in the GitHub repository open **Settings > Secrets and variables > Actions > New repository
secret**, name `MONGODB_URI`, value the Atlas connection string. It can also be started by hand from the
**Actions** tab. Rehearsed on 13 November 2026 in a clean copy of the repository: 2 minutes 19 seconds, and the
56 predictions were identical to the ones made on the developer's machine.

New satellite passes are files, not database rows, so the job commits them to `production` (the default branch since 7 December 2026; before that `main`)
(`data/labels/.cache/` month files and `district_flood_observations.json`, as the user
`rokkha-daily-update`). Render redeploys from that commit, which keeps the satellite timeline and the
"observed" map of the hosted backend up to date. **Run `git pull` before you start work**: there is usually
one such commit per day. The month cache is kept in the repository for this reason: with it, the job rebuilds
the observations file from every month exactly as a developer's machine does.

**Two things seen in live use (15 November 2026):**

- **GitHub starts scheduled jobs late**, sometimes by hours (the 14 November run started at 10:44 UTC instead of
  03:30, and the 17 November one at 12:12 UTC). Until it runs, the portal's "Today" button shows grey districts
  with "No forecast for this date". Fixed on 17 November, see below.
- **A restart of the hosted backend broke a running update (17 November).** Render and the job's own copy of the
  backend share one database, and every server start closed all "running" ingestion runs, including the job's.
  Now each run notes the time whenever it makes progress (`heartbeat_at`); a starting server, or a new run,
  closes only runs silent for more than 30 minutes (`RUN_STALE_AFTER`). If the update still fails (for example
  Open-Meteo timing out), the job tries once more after 10 minutes; it resumes where it stopped.
- **The satellite catalogue (EODC STAC) can be down** (on 15 November it answered `502 Bad Gateway`). The job then
  logs `satellite passes NOT refreshed`, predicts with the passes already stored, and still succeeds. Nothing is
  lost: every run fetches this month and the last, so the next run that reaches the catalogue adds the missed
  passes.

**Starting the daily update on time (since 17 November 2026).** GitHub's own timer is now only a backup (03:30
and 06:17 UTC). The main start comes from a free outside timer, [cron-job.org](https://cron-job.org), which at
03:30 UTC asks GitHub to run the workflow. The job's first step checks the hosted backend: if today (UTC) already
has predictions it stops within seconds, so several starts a day do no harm. To redo a day anyway, start it by
hand with **force** ticked. One-time setup (only the repository owner can do it; never paste the token anywhere
else, including chats):

1. GitHub > your picture > **Settings > Developer settings > Personal access tokens > Fine-grained tokens >
   Generate new token**. Name `rokkha-daily-timer`, expiry 90 days (put a reminder in your calendar),
   **Repository access: Only select repositories > Rokkha**, **Permissions > Repository > Actions: Read and
   write** (nothing else). Generate and copy it.
2. Sign up at cron-job.org > **Create cronjob**:
   - URL `https://api.github.com/repos/yunuszoro46-sketch/Rokkha/actions/workflows/daily-update.yml/dispatches`
   - Schedule: every day at **09:30**, time zone **Asia/Dhaka** (= 03:30 UTC).
   - **Advanced**: request method **POST**; headers `Authorization: Bearer <the token>`,
     `Accept: application/vnd.github+json`, `X-GitHub-Api-Version: 2022-11-28`; request body `{"ref":"production"}` (was `{"ref":"main"}` until 7 December 2026).
   - Save, then press **Test run**: GitHub answers `204 No Content`, and a run started by `workflow_dispatch`
     appears in the **Actions** tab within a minute.
3. If the token expires the timer's runs fail (401) and the GitHub backups take over, late again. Make a new
   token and paste it into the cron-job.org header.

What the automatic run does **not** do:

- It does not retrain or change the model.

The satellite step needs `requirements-dev.txt` (rasterio) and rewrites
`data/labels/district_flood_observations.json`; the running backend notices the new file by itself. Git will
show that file as changed: commit it when you want to publish the newer passes. If the satellite archive cannot
be reached, the update says so and still predicts with the passes already stored. `--no-satellite` skips the step.
Checked on 11 November 2026: all 56 districts had a pass from the last 30 days (41 from the day before), and
no district reached the watch level.

**Model delivery.** Training writes two files into `data/models/`: `flood_model.json` (the XGBoost model) and
`flood_model.meta.json` (model version, input names, training and test periods, measured results, the calibration
curve, and the `watch` / `alert` thresholds chosen from the validation year). The API loads them when they appear;
no code change is needed.

A predicted probability is not the same as model confidence, rainfall alone is not flood prediction, and a
rule-based score must never be presented as an ML prediction.

## 14. Working on the project

Backend and frontend are separated into `Backend/` and `Frontend/`, integrated through versioned REST APIs. The
frontend developer's guide is [docs/FRONTEND_API_GUIDE.md](docs/FRONTEND_API_GUIDE.md).

When contributing:

- Keep HTTP handling in routers, logic in services, storage access in repositories, contracts in schemas.
- Preserve GeoJSON `[longitude, latitude]` order.
- Never invent geographic or hazard data and present it as real; document sources, licenses and limitations.
- Keep "observed" (did flood) and "modelled hazard" (could flood) separate.
- Add automated tests for changed behaviour; run `python -m pytest` before committing.
- Never commit `.env` or secrets.
- Update this README when behaviour changes.

On a developer's machine (local database, no `RENDER` variable) every endpoint is open. Anywhere else, and on the
public server (`PUBLIC_READ_ONLY=true`), the data-changing endpoints are off or admin-only (see "Hosting on Render"
and Milestone 07.6: a missing or unreadable setting no longer opens them). There is no general rate
limiting yet.

**Climate Shield (Rokkha) — building toward reliable flood-risk intelligence for Bangladesh.**
