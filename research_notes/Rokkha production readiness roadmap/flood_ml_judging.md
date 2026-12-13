# Improving Rokkha's district flood model and what climate/AI hackathon judges reward

Scope note: about 18 tool calls were used. Some sub-questions (IMD, India-WRIS, ERA5-Land latency, FABDEM/GLO-30 licences, the AI Builders Congress rubric) could not be checked within that budget and are listed under Gaps. Statements marked "(unverified)" come from background knowledge and need checking before they are quoted.

## 1. Upstream and cross-border rainfall and river data (India, Nepal, Bhutan, China)

### Takeaway
Four free sources together cover most of the upstream catchment with near-real-time latency: GPM IMERG Early/Late (rainfall about 4 h / 12–14 h behind), CHIRPS-GEFS (bias-corrected 1–16 day rain forecasts), the GloFAS v4 reanalysis plus forecasts (via the Open-Meteo Flood API, which Rokkha already uses, so more points cost nothing) and HydroBASINS polygons for aggregating rain by catchment. FFWC/BWDB water-level data exists behind an API with almost no documentation and needs direct contact with BWDB.

### Cited Findings
- IMERG V07B is the current version. V07B Early and Late production started on 6 June 2024, V06 Early/Late stopped on 3 June 2024, and NASA advises against mixing versions. — [Earthdata IMERG HHL V07 catalog](https://www.earthdata.nasa.gov/data/catalog/ges-disc-gpm-3imerghhl-07); [GPM IMERG Early Run page](https://gpm.nasa.gov/taxonomy/term/1357)
- IMERG Early has a minimum latency of about 4 h. Late is given as 14 h in one GPM notice and as 12 h in a later one. Early uses forward propagation only (no backward step). — [GPM IMERG Early Run](https://gpm.nasa.gov/taxonomy/term/1357)
- CHIRPS preliminary pentads arrive about 2 days late and the final monthly data about 2.5 weeks late. CHIRPS-Prelim (blended with GTS stations) arrives in under 5 days. — [GEE community catalog: CHIRPS prelim](https://gee-community-catalog.org/projects/chirps_prelim/); [UCSB CHC data](https://www.chc.ucsb.edu/data)
- CHIRPS-GEFS is a bias-corrected, downscaled version of NCEP GEFS v12 at 0.05°. It gives daily forecasts of 1- to roughly 15/16-day rain totals and pentad forecasts from October 2020. — [Harrison et al., Scientific Data (PMC9246965)](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC9246965/); [CHC data](https://www.chc.ucsb.edu/data)
- By default the Open-Meteo Flood API serves GloFAS v4 as a seamless series from 1984 up to a forecast about 7 months ahead. A third-party guide says 30 days. Ensemble statistics (median, max, plus mean/min/p25/p75 in some clients) are available for forecasts only. The endpoint is https://flood-api.open-meteo.com/v1/flood. — [Open-Meteo Flood API docs](https://open-meteo.com/en/docs/flood-api); [R openmeteo river_discharge docs](https://search.r-project.org/CRAN/refmans/openmeteo/html/river_discharge.html); [openmeteo-rs flood vars](https://docs.rs/crate/openmeteo-rs/1.0.0/source/src/variables/flood.rs)
- HydroBASINS has 12 nested Pfafstetter levels at 15 arc-seconds and may be used for scientific, educational and commercial purposes. It is also in Google Earth Engine (WWF/HydroSHEDS/v1/Basins/hybas_12). — [HydroSHEDS HydroBASINS](https://hydrosheds.org/page/hydrobasins); [GEE HydroATLAS level 12](https://developers.google.com/earth-engine/datasets/catalog/WWF_HydroATLAS_v1_Basins_level12); [HydroBASINS TechDoc](https://data.hydrosheds.org/file/technical-documentation/HydroBASINS_TechDoc_v1c.pdf)
- MERIT Hydro is dual-licensed: CC BY-NC 4.0, or ODbL 1.0 (commercial use allowed, but derived data must be shared under ODbL). Figures in papers are not "derived data". — [MERIT Hydro](https://global-hydrodynamics.github.io/MERIT_Hydro); [mghydro basin rasters](https://mghydro.com/watersheds/rasters)
- The FFWC/BWDB API hosts (api3.ffwc.gov.bd, api.ffwc.gov.bd) say they offer real-time water levels, historical readings, station geodata and 24/48 h forecasts. Support is api.support@bwdb.gov.bd. The host did not resolve from this environment (DNS ENOTFOUND, 17 Nov 2026). — [api.ffwc.gov.bd](https://api.ffwc.gov.bd/); [api3.ffwc.gov.bd](https://api3.ffwc.gov.bd)
- FFWC monitors about 116 water-level stations, read every 3 h from 6 am to 6 pm. Warning bands are relative to each station's danger level (DL): normal, warning, flood (DL to DL+100 cm) and severe (>DL+1 m). A June 2025 bulletin had 18 stations above DL. Older bulletins list 101–109 stations. — [TBS News on the new FFWC system](https://www.tbsnews.net/node/1269886); [FFWC bulletin PDF via BAMIS](https://www.bamis.gov.bd/res/ffwc/ffb.pdf); [Dhaka Tribune](https://www.dhakatribune.com/bangladesh/nation/383099/ffwc-water-rises-at-73-river-stations-falls-at)
- An older FFWC document says flood levels in Bangladesh cannot be forecast more than 3 days ahead. FFWC combines weather forecasts, dense gauges and satellite data into 3-day water-level forecasts. — [FFWC doc (portal.gov.bd)](https://file-rajshahi.portal.gov.bd/uploads/fd07c668-af78-407c-9223-2f78ea318f34//631/99a/cb0/63199acb03766842952144.pdf); [Daily Star explainer](https://online87.thedailystar.net/tech-startup/news/how-track-floods-online-3682756)
- Sylhet haor: April rain averaging above about 250 mm across Meghalaya and Assam, or about 400 mm in Sylhet, is linked to severe flash floods (study of 1995–2022). — [J. Water & Climate Change, Nov 2023 (DOAJ)](https://doaj.org/article/184e0ebfdef04c719571746b1bf2edbe)
- Cherrapunji recorded 972 mm in 24 h on 17 June 2022. Extreme days (≥150 mm) in western Meghalaya roughly quadrupled over 1950–2021 compared with 1950–80, and weather models struggle to forecast these amounts. — [TBS News](https://www.tbsnews.net/node/790950); [Daily Star](https://images.thedailystar.net/node/3635536)

### Inferences
- **Upstream rain features (top priority, cheapest win).** Use HydroBASINS level 6–8 to draw the contributing area upstream of each Bangladesh entry point: Brahmaputra at Bahadurabad, Ganges at Hardinge Bridge, the Barak/Surma-Kushiyara entry near Amalshid, and the Meghalaya south-slope basins that drain into the Sunamganj/Netrokona haors. Sum IMERG Late (or Early) and CHIRPS-GEFS daily rain over each area at 1/3/7-day windows, plus 1–3 day forecast totals. Then give each district a few features weighted by "upstream basin feeds this district". Meghalaya plateau rain over 24–72 h should be its own feature for the 5–6 north-east districts.
- **More GloFAS points (zero new infrastructure).** Ask Open-Meteo for discharge at upstream points inside India (for example Pandu/Guwahati on the Brahmaputra, Farakka on the Ganges, Barak at Silchar) and for the ensemble forecast median/max at lead 1–5 days. The model then sees the flood wave 2–5 days before it reaches Bangladesh. GloFAS forecast stats are forecast-only, so historical training needs the GloFAS reforecast from the CEMS Early Warning Data Store (unverified) or must rely on reanalysis lags.
- IMERG access options: NASA GES DISC through an Earthdata login (free), GEE `NASA/GPM_L3/IMERG_V07` (unverified ID), or Open-Meteo's satellite/ensemble APIs (unverified). For training, use IMERG Final for history and Early/Late operationally, but check the bias between them.
- Use the 250/400 mm April thresholds from the 2023 paper as a sanity check and as a feature: cumulative pre-monsoon rain over Meghalaya and Assam.

### Gaps
- IMD gridded rainfall (0.25°, free for research through the IMD Pune site) and India-WRIS station data: access terms and latency were not verified. India-WRIS gauge data is commonly reported to be limited or delayed for transboundary rivers (unverified).
- ERA5-Land latency (commonly said to be about 5 days) and ERA5T latency were not verified.
- Whether FFWC historical water levels can be obtained in bulk for training was not confirmed. Email BWDB.
- Nepal (DHM) and Bhutan (NCHM) real-time hydromet portals were not researched. China gives no open data for the Yarlung Tsangpo.

## 2. Google Flood Hub: how it works, lessons for a small team, and access

### Takeaway
Flood Hub runs one global LSTM, trained on thousands of gauges and fed by several weather products, that gives probabilistic streamflow up to 7 days ahead. Inundation models sit on top. In Bangladesh it uses BWDB data. Its API is free and CC BY 4.0, but there is a waitlist and access is mainly for experts. The GRRR reanalysis/reforecast dataset is public.

### Cited Findings
- The Nature 2024 model uses two LSTMs in sequence (a hindcast LSTM on historical weather and a forecast LSTM on forecast weather). Output is a probabilistic CMAL distribution. It was trained on 5,680 GRDC gauges (1980–2023), with cross-validation out-of-sample in both time and location. It was benchmarked against GloFAS: its 5-day-lead reliability matched or beat GloFAS nowcasts, and its accuracy on 5-year return-period events matched or beat GloFAS on 1-year events. — [Nearing et al. 2024, Nature](https://www.nature.com/articles/s41586-024-07145-1.pdf); [Google Research blog 2024](https://research.google/blog/using-ai-to-expand-global-access-to-reliable-flood-forecasts/); [Phys.org](https://phys.org/news/2024-03-ai-traditional-methods-struggle.html)
- The updated model has a separate embedding network per weather product, combined according to which products are available, so it tolerates missing inputs. Inputs are IMERG, NOAA CPC, ERA5-Land and the precipitation and temperature from Google DeepMind's weather model, plus static HydroSHEDS attributes. It trains on about 16,000 gauges (mostly through Caravan), gives 7-day lead with 7-day skill equal to the old 5-day skill, and was evaluated on NSE across 3,079 basins. It has about 250k unvalidated "virtual gauges" in 150+ countries. — [Google Research blog (updated model)](https://research.google/blog/a-flood-forecasting-ai-model-trained-and-evaluated-globally/)
- Public data: the GRRR (Google Runoff Reanalysis & Reforecast) dataset has reforecasts for 2016–2023 and reanalysis for 1980–2023. There is also an Inundation History dataset for 1999–2020. — [Google Research blog](https://research.google/blog/a-flood-forecasting-ai-model-trained-and-evaluated-globally/); [Flood Forecasting API docs](https://developers.google.com/flood-forecasting)
- API access needs a waitlist form, then an approval email, a GCP project ID, an API key and enabling the API. It is free and CC BY 4.0, at floodforecasting.googleapis.com. Bellingcat says access is limited to pilot participants. — [developers.google.com/flood-forecasting](https://developers.google.com/flood-forecasting); [REST reference](https://developers.google.com/flood-forecasting/rest); [Bellingcat toolkit](https://bellingcat.gitbook.io/toolkit/more/all-tools/google-flood-hub)
- In Bangladesh, Google partnered with BWDB, covers more than 40M people and plans national coverage. It uses BWDB historical and real-time data. — [Google blog: Advanced Flood Hub features](https://blog.google/technology/ai/advanced-flood-hub-features-for-aid-organizations-and-governments/); [Daily Star](https://online87.thedailystar.net/tech-startup/news/how-track-floods-online-3682756)
- GiveDirectly uses Flood Hub forecasts to send cash before floods in northern Bangladesh and plans an RCT in 2026 in Gaibandha covering more than 100k families. In India, 65% of people who got warnings took protective action (a behavioural survey, not a skill score). — [Scroll.in](https://scroll.in/article/1087739/in-bangladesh-google-ai-helps-deliver-cash-before-floods); [Google blog](https://blog.google/technology/ai/advanced-flood-hub-features-for-aid-organizations-and-governments/)

### Inferences
- Lessons Rokkha can apply:
  1. Validate out-of-sample in both time and space (leave-districts-out as well as leave-years-out).
  2. Benchmark against a strong operational baseline. GloFAS-threshold exceedance or FFWC DL status is a better benchmark than persistence alone.
  3. Report skill as a function of lead time and return period.
  4. Design for missing inputs, for example satellite gaps (XGBoost handles NaN natively).
  5. Report probabilistic outputs.
- Feasible in 5 weeks: apply for the API waitlist now, which also shows engagement with the partnership. If access comes through, use Flood Hub gauge status as a feature or a comparison baseline. Use GRRR reforecasts as an extra discharge feature and as a historical baseline. Do not try to train a global LSTM.
- Pitch Rokkha as complementary: district-level, multi-hazard, SMS/alerts and Bangla UX. Do not pitch it as competing on river forecasts.

### Gaps
- No published Bangladesh-specific skill scores for Flood Hub were found.
- Waitlist turnaround time is unknown.
- The GRRR download location and format were not checked (likely Zenodo/GCS, unverified).

## 3. Better labels and targets

### Takeaway
GFM systematically misses urban, densely vegetated and heavy-rain/wind scenes and marks them as "excluded". Adding MODIS/VIIRS daily optical flood composites (now with a 2003–2025 archive that separates "unusual" from "recurring" flooding), and possibly FFWC danger-level exceedance as a second target, would give denser, less revisit-limited labels.

### Cited Findings
- The GFM exclusion mask flags pixels where SAR mapping is not feasible: urban areas, dense vegetation, low-backscatter surfaces such as sand, topographic distortion/shadow and poor Sentinel-1 coverage. No likelihood is given inside the mask. — [GFM Product User Manual: Technical Overview](https://extwiki.eodc.eu/GFM/PUM/TechnicalOverview)
- GFM can miss floods in urban areas, dense vegetation, and under strong wind or heavy rain. Known artefacts include no-data stripes, sandbank false positives at high tide and over-detection from fast-growing vegetation. — [GFM PUM Recommendations](https://extwiki.eodc.eu/GFM/PUM/Recommendations); [UN-SPIDER S1+S2 practice](https://www.un-spider.org/node/13456)
- UN-SPIDER's recommended practice combines GFM with Sentinel-2 flood masks and a DTM to fill underestimated areas and exclusion zones. — [UN-SPIDER](https://www.un-spider.org/node/13456); [RP FLEXTH slides](https://un-spider.org/sites/default/files/RP_FLEXTH_S1S2.pptx.pdf)
- NASA LANCE has two daily global ~250 m NRT flood products, MODIS MCDWD and VIIRS VCDWD, as 1-, 2- and 3-day composites (F1/F2/F3) to reduce cloud effects. — [NASA Global Flood Product](https://www.earthdata.nasa.gov/global-flood-product); [LANCE NRT Global Flood](https://www.earthdata.nasa.gov/learn/articles/lance-nrt-global-flood); [VIIRS 3-day GeoTIFF](https://catalog.data.gov/dataset/viirs-jpss1jpss2-global-flood-product-l3-nrt-250m-3-day-geotiff)
- April 2026: NASA released a reprocessed MODIS flood archive for 2003–2025 on LAADS DAAC. Since December 2025 the product separates recurring flooding (flooded in ≥7 of 22 years, by month) from unusual flooding. NRT files stay on LANCE for about 1 week, and from 2026 MODIS NRT is archived permanently. — [NASA Earthdata blog, 10 Apr 2026](https://www.earthdata.nasa.gov/news/blog/nasa-enhances-global-flood-products-smarter-detection-flooding-release-23-year-archive)
- FFWC danger-level bands give a clear binary/ordinal target per station (DL exceedance; severe = DL+1 m). — [TBS](https://www.tbsnews.net/node/1269886)

### Inferences
- **Multi-sensor label.** Positive = GFM ≥10% unusual water OR MODIS/VIIRS F3 "unusual flood" ≥X% of the district. Keep track of which sensor fired. Optical gives near-daily observations in the dry season but is cloud-blocked during the monsoon, while SAR sees through cloud, so the two complement each other. The NASA "unusual vs recurring" split matches Rokkha's "unusual water" definition.
- **Irregular revisit.** Train on "observed days only", but add a label-age feature and use a censored/masked loss. Alternatively, change the target to "flooded at any observation within the next k days (k=3)", which matches how people use a warning and reduces the "1 in 4 new onsets" problem caused by sampling.
- **Second target per river district:** P(any FFWC station in or near the district exceeds DL within 1–3 days). This is daily and dense, which helps flash-flood districts. It needs bulk FFWC history (see Gaps in section 1). The GloFAS reanalysis exceeding its 2/5-year return period can act as a proxy label where FFWC is unavailable.
- **The 8 unsupported hill/urban districts.** Give rule-based or rainfall-threshold alerts (IMERG + forecast rain beyond local percentiles) and label them clearly as "rain-based, not satellite-validated".

### Gaps
- Quantified GFM false-negative rates in Bangladesh were not found.
- Sentinel-2 cloud-free frequency in the Bangladesh monsoon was not quantified.

## 4. Flash-flood onset (Sylhet/Sunamganj) and lead times beyond 1 day

### Takeaway
New-onset floods are mostly driven by rain and by upstream discharge already on its way. Lagged upstream catchment rain (IMERG), GloFAS upstream discharge, and ensemble rain forecasts (CHIRPS-GEFS/GEFS/ECMWF ENS) for lead 1–3 days fed into the same XGBoost are the realistic 5-week path. An LSTM is optional.

### Cited Findings
- Flood Hub's skill improvement grows with lead time when a good weather-forecast input is added. Separate hindcast and forecast branches handle observed and forecast meteorology. — [Google Research blog](https://research.google/blog/a-flood-forecasting-ai-model-trained-and-evaluated-globally/); [Nearing et al. 2024](https://www.nature.com/articles/s41586-024-07145-1.pdf)
- CHIRPS-GEFS gives bias-corrected daily 1–15 day forecasts made for early warning. — [PMC9246965](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC9246965/)
- In June 2022 heavy rain was forecast 3 days ahead, yet rapid runoff still caught people unprepared. Forecasting flash floods in this region remains hard. — [TBS](https://www.tbsnews.net/node/790950); [AccuWeather](https://accuweather.com/en/weather-news/historic-flooding-in-bangladesh-northern-india/1205183)
- FFWC: about 3 days is the practical limit for forecasting flood levels. — [FFWC doc](https://file-rajshahi.portal.gov.bd/uploads/fd07c668-af78-407c-9223-2f78ea318f34//631/99a/cb0/63199acb03766842952144.pdf)

### Inferences
- **Direct multi-horizon models.** Train one XGBoost per lead time (L = 1, 2, 3, 5 days) with features known at issue time t only. That means past-rain windows ending at t, forecast rain for t+1…t+L (with ensemble mean and P(>50 mm) from GEFS/ECMWF ENS), GloFAS forecast discharge at t+L and upstream discharge lags. Report skill curves by lead time.
- **Onset-specific modelling.** Add an "onset" target (flooded at t+L and not flooded at the last pass), or reweight onset rows. Evaluate onset recall separately; Rokkha already reports 1 in 4, which shows rigour.
- **Rate features.** Discharge 1- and 3-day change at the upstream points, rain intensity (max 3-hourly IMERG over the Meghalaya basins) and soil-moisture proxies (ERA5-Land swvl1 or an antecedent precipitation index).
- **Hindcast leakage risk.** Historical forecast-rain features must come from archived forecasts (Open-Meteo has a "previous runs"/historical forecast API; unverified for the date range) or from reanalysis with injected noise. Otherwise training uses perfect future rain and skill is inflated. Say this explicitly to judges.
- An LSTM/TFT over district sequences is feasible but risky in 5 weeks, given only about 21k labelled rows. Gradient boosting plus good features is the defensible choice. If an LSTM is tried, present it as an ablation.

### Gaps
- No peer-reviewed comparison of ML methods specifically for haor flash-flood onset was found in this budget.
- Archive availability of Open-Meteo ensemble and previous-runs data was not verified.

## 5. Sub-district (upazila) and village-level risk

### Takeaway
Downscale the district probability to upazila or village level using static susceptibility (HAND from a DEM, JRC hazard zones and historical flood frequency from the NASA 2003–2025 archive) multiplied by exposure (WorldPop). This is a standard, explainable approach.

### Cited Findings
- NASA's monthly recurring-flood masks (≥7/22 years) and the 23-year MODIS archive give a per-pixel climatological flood frequency at 250 m. — [NASA Earthdata blog](https://www.earthdata.nasa.gov/news/blog/nasa-enhances-global-flood-products-smarter-detection-flooding-release-23-year-archive)
- The MERIT Hydro licence (CC BY-NC or ODbL share-alike) applies to derived rasters such as HAND computed from it, so a commercial service would need to publish those derivatives under ODbL. — [MERIT Hydro](https://global-hydrodynamics.github.io/MERIT_Hydro)
- UN-SPIDER's practice uses a DTM-based step to infer flood extent in GFM exclusion areas. — [UN-SPIDER](https://www.un-spider.org/node/13456)

### Inferences
- Pipeline: upazila boundaries from HDX COD-AB (Bangladesh adm3; licence usually CC BY-IGO, unverified) → per-upazila share of low-HAND pixels (HAND < 5 m) → historical flood frequency → WorldPop 100 m population in low-HAND, frequently flooded cells. Then risk_upazila = P(district) × relative susceptibility, renormalised, which gives "people likely affected".
- DEM choice: FABDEM (forest/building removed, built on Copernicus GLO-30; reported licence CC BY-NC-SA, unverified) or Copernicus GLO-30 (free with attribution, unverified). MERIT Hydro already supplies HAND-like layers. Bangladesh is extremely flat, so DEM error (±2 m) is large relative to relief. State that limitation.
- Present upazila output as "relative exposure within district", not as an independent forecast, unless it has been validated against GFM pixels.

### Gaps
- FABDEM, Copernicus GLO-30, WorldPop and HDX COD-AB licence terms were not verified in this session.
- No existing global HAND dataset licence was confirmed.

## 6. Verification and production monitoring

### Takeaway
Use the WMO JWGFVR set of methods: a contingency table (POD, FAR, CSI/ETS) for each alert tier, and Brier score with reliability/attributes diagrams for probabilities. Score every day's archived forecast automatically once the matching satellite pass arrives, and publish the results as a public "track record" page.

### Cited Findings
- JWGFVR (WWRP/WGNE) groups verification methods into dichotomous, multi-category, continuous, probabilistic and spatial types, and advises WMO WIPPS on verification standards. — [WMO JWGFVR](https://community.wmo.int/en/node/233249); [CAWCR Forecast Verification: Issues, Methods and FAQ](https://cawcr.gov.au/projects/verification/verif.html)
- Definitions: POD = hits/(hits+misses); FAR = false alarms/(hits+false alarms); CSI = hits/(hits+misses+false alarms). CSI depends on base rate, and the Gilbert skill score (ETS) is the base-rate-adjusted alternative. Brier = MSE of probability forecasts (0 is perfect). A reliability diagram plots observed frequency against forecast probability, and adding the no-resolution line makes it an "attributes diagram". — [NWS Glossary of Forecast Verification Metrics](https://www.weather.gov/media/owp/oh/rfcdev/docs/Glossary_Forecast_Verification_Metrics.pdf); [NOAA SWPC glossary](https://www.Swpc.Noaa.Gov/sites/default/files/images/u30/Forecast%20Verification%20Glossary.pdf)
- Flood Hub validation practice: out-of-sample in time and space, with a strong operational benchmark (GloFAS) and a note on which way benchmark bias runs. — [Nearing et al. 2024](https://www.nature.com/articles/s41586-024-07145-1.pdf)

### Inferences
- **Metrics to report.**
  - Already reported: PR-AUC against a persistence baseline (good).
  - Add POD/FAR/CSI/ETS for each tier (Watch/Warning) and lead time.
  - Add Brier Skill Score against climatology and persistence.
  - Add reliability diagrams for 2023–24 and 2025.
  - Report onset POD separately.
  - Use block-bootstrap confidence intervals by event or season. With so few events, CIs matter.
- **Production loop.** Store each issued forecast (district, issue time, lead, probability, tier, model version). When a GFM/VIIRS observation arrives, join it to the forecast. Publish rolling 30/90-day and season-to-date POD/FAR/CSI/Brier on a public track-record page, including misses (for example "we missed Sunamganj on X").
- **Drift monitoring.** Watch feature distributions (PSI on rain and discharge), input feed latency/missingness alarms (IMERG/GloFAS/GFM late), calibration drift (rolling reliability slope) and alert-rate per district against climatology.

### Gaps
- No specific WMO guidance document on flood early-warning verification (as opposed to general forecasts) was retrieved. The CAWCR site is the de facto JWGFVR reference.

## 7. What climate/AI hackathon judges reward

### Takeaway
No public rubric for the AI Builders Congress Climate track was found. Comparable events consistently score 4–5 criteria: impact, creativity/innovation, technical validity/execution, relevance to the challenge, and presentation/demo. Presentation often carries as much weight as the rest.

### Cited Findings
- NASA Space Apps 2025 scores five criteria: Impact, Creativity, Validity, Relevance and Presentation. The guide says presentation deserves equal attention to the other four. Earlier years used impact, creativity, product, sustainability and presentation. — [Space Apps Judging & Awards Guide](https://www.spaceappschallenge.org/resources/judging-awards-guide); [2014 judging](https://2014.spaceappschallenge.org/about/judging/)
- A "Code the Climate" hackathon rubric weights creativity/originality at 20%. A university rubric weights "Socially Responsible Impact" at 20%. — [UNISA Code the Climate rubric (PDF)](https://adovh.unisa.ac.za/pluginfile.php/886141/mod_folder/content/0/Rubric%20Code%20the%20Climate%20Hackathon.pdf); [CGU Hackathon rubric](https://research.cgu.edu/hackathon/home/judging-rubric/)
- A generic 100-point AI-hackathon scheme starts with problem definition and solution clarity (20 pts). AI hackathons usually judge innovation, technical execution, impact, presentation and design. — [Scoring metrics example](https://subdued-perigee-1d8.notion.site/Breakdown-of-Scoring-Metrics-1a73de37a20e80e3a08ed7c165d3e2cb); [Masai: How to win an AI hackathon 2026](https://www.masaischool.com/blog/how-to-win-an-ai-hackathon-in-2026-full-guide/)
- Other evaluation frameworks: AI Action Summit hackathon deliverables and evaluation; Interledger judging process; IBM Call for Code global challenge. — [AI Action Summit participant guide](https://alliance.numerique.gouv.fr/hackathon/ai-action-summit/participant-guide/deliverables-and-evaluation); [Interledger judging](https://interledger.org/summit/hackathon/resources/judging); [IBM Call for Code](https://developer.ibm.com/callforcode/global-challenge)
- Real-world evidence that resonates in this domain: GiveDirectly's anticipatory cash with Flood Hub in Bangladesh, and the India finding that 65% of warned people acted. — [Scroll.in](https://scroll.in/article/1087739/in-bangladesh-google-ai-helps-deliver-cash-before-floods); [Google blog](https://blog.google/technology/ai/advanced-flood-hub-features-for-aid-organizations-and-governments/)

### Inferences
How to map Rokkha onto the likely criteria:
- **Impact/relevance.** Quantify people covered (WorldPop × districts), name the hazards (haor flash floods, monsoon riverine) and show the alert path end-to-end (SMS/push in Bangla). A letter of interest or a meeting note from FFWC/BWDB, BDRCS, a union parishad or an NGO such as GiveDirectly counts heavily as "partnership". The Google Flood API waitlist application is a small signal.
- **Validity/rigour.** A held-out, forward-in-time test (2023–24, 2025) against persistence is already stronger than most hackathon entries. Adding a GloFAS/FFWC baseline, CSI/ETS, reliability diagrams and a live track-record page would be a differentiator. Report honest limits openly: 1 in 4 onset floods caught, 8 districts unsupported, label noise from GFM. Judges usually reward candour backed by numbers.
- **Explainability.** Per-district SHAP waterfall ("why is Sunamganj at Warning today: Meghalaya 72 h rain 310 mm, Barak discharge +40%") shown in the UI and the alert text.
- **Innovation.** Cross-border catchment features, a multi-sensor label, and upazila downscaling with exposure.
- **Scalability.** Uses only free global data (IMERG, GloFAS, GFM, HydroBASINS), so the pipeline can be transferred to other deltas (Nepal Terai, Assam).
- **Demo quality.** Replay a real event, such as the June 2022 Sylhet or August 2024 Feni/Cumilla floods: forecast on day −3/−1, the alert sent, and the satellite truth. Show a live "today" map and keep a short video backup.

### Gaps
- No public judging rubric for "AI Builders Congress" was found. Check the competition brief in the user's memory or ask the organisers. Weights are unknown.
- Climate Change AI and UNDRR/Early Warnings for All evaluation criteria were not retrieved within the budget.
