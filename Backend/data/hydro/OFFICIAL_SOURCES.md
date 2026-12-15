# Official river-station sources: what was actually reached (2026-12-15)

Access classes: ACCESSIBLE (retrieved and inspected) / PARTIALLY ACCESSIBLE / REGISTRATION REQUIRED / UNAVAILABLE / UNVERIFIED.

| Source | URL | Class | What was seen | Missing |
|---|---|---|---|---|
| FFWC public observed water-level table | http://old.ffwc.gov.bd/ffwc_charts/waterlevelobs.php | **ACCESSIBLE** | 116 stations by basin, river and station name; danger level (mMSL); two daily 06:00 readings; table dated 2026-12-13. Only 29 stations show a value other than 0.00. | No station IDs, no coordinates, no history, no timezone statement, no meaning given for 0.00. |
| FFWC public forecast table | http://old.ffwc.gov.bd/ffwc_charts/waterlevelfcast.php | **PARTIALLY ACCESSIBLE** | 82 forecast-station rows. | The extra column and forecast dates are not explained, so forecasts are saved raw and not interpreted. |
| FFWC flash-flood pages | http://old.ffwc.gov.bd/flashflood/data_wl.php, index_map.php | **PARTIALLY ACCESSIBLE** | North-east station names, current level, danger level, district/upazila. | Map markers are pixel positions on an image: no geographic coordinates. |
| FFWC web app and API | https://ffwc.gov.bd/ , https://api.ffwc.gov.bd/ | **REGISTRATION REQUIRED** | The API home page says: documentation "will be provided upon registration"; support api.support@bwdb.gov.bd. It lists real-time and historical water levels, forecasts (24/48 h), station locations. The site's own code shows a token login and a registration route. | Nothing retrieved. Keys or tokens embedded in the site's public JavaScript were NOT used: they are not credentials issued to Rokkha. |
| BWDB Hydrology portal | http://hims.bwdb.gov.bd/ | **REGISTRATION REQUIRED** | Menus for water level, discharge, rainfall, salinity, sediment; "Data Availability", "Rate of Data", "Data Application Form", "User Registration". | Station lists, IDs, coordinates and history need the registration or application. Fees unknown. |
| BWDB / FFWC home | https://www.bwdb.gov.bd/ | ACCESSIBLE (general site) | Institutional pages. | No station data. |
| India CWC | https://cwc.gov.in/ | **UNAVAILABLE** | Automated requests received `401 Unauthorized`. | Nothing. A web search says CWC and India-WRIS publish unclassified station data and flood-season levels, with restricted data by request under its 2018 policy. Not verified by access. |
| India-WRIS | https://indiawris.gov.in/ | **UNAVAILABLE** | Connection failed from this machine. | Nothing. |
| Farakka Barrage | (no official source found) | **UNAVAILABLE / UNVERIFIED** | No official gate, release or upstream/downstream level source was reached. | Everything. |
| Copernicus GloFAS (CDS/EWDS) | https://ewds.climate.copernicus.eu/datasets/cems-glofas-historical | **REGISTRATION REQUIRED** | Dataset page: gridded modelled daily discharge (ERA5-forced LISFLOOD), 0.05° for v4/v5, free after login and licence acceptance. | Download needs an account. The project already ingests GloFAS through the Open-Meteo flood API instead (modelled cells, see `data/ingestion/sites.json`). |
| GloFAS website | https://global-flood.emergency.copernicus.eu/ | ACCESSIBLE (general site) | Product information. | Forecast downloads need registration. |

## What this means

* **Verified physical stations with official IDs and coordinates: 0.** The public FFWC table gives 116 gauge *names* with river, basin and danger level. They are stored as physical-gauge records with `official_station_id = null`, `location = null` and a reach association of MISSING.
* The "0.00" readings (87 of 116 stations on the saved page, for example Dhaka-Buriganga, Aricha) are not credible levels. They are kept as raw text and flagged `SUSPECT_ZERO`, with no value.
* FFWC observed data are **water levels in mMSL**, GloFAS gives **modelled discharge in m3/s**. They are different variables and are never converted.
* Names on the FFWC page that resemble Rokkha's GloFAS site names (Bahadurabad, Kaunia, Hardinge, Goalondo, Sunamganj, Sylhet) are a hint for a human, not an association.

## Next steps (need the owner)

1. Register for the FFWC API (api.support@bwdb.gov.bd) and/or file a BWDB hydrology data request, to get station IDs, coordinates, history and forecasts, and to read their reuse terms.
2. Ask CWC / India-WRIS for upstream gauge access (Farakka, Hardinge Bridge inflow, Teesta/Barak) and the gate-operation question for Farakka.
3. Only after official coordinates exist, run `associate_station_to_reach` (candidate matching) and a human review for VERIFIED.
