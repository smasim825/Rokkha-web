# Rokkha: pitch report and system architecture

Rokkha forecasts district flooding in Bangladesh, then helps rescuers reach the people the water traps.

- **Live platform:** https://rokkha-app.vercel.app
- **Full pitch report:** [rokkha-pitch-report.html](rokkha-pitch-report.html). Download it and open it in a browser: what is live, model results against simple rules, responsible-AI safeguards, architecture, engineering scale, limits, the next steps and a three-minute demo.
- **Architecture diagram:** [architecture.png](architecture.png) for slides, [architecture.svg](architecture.svg) for any size.

## System architecture

![Rokkha system architecture: web app on Vercel, FastAPI on Render, MongoDB Atlas, a daily forecast pipeline and a human-confirmed rescue flow](architecture.png)

Two journeys, one backend. The model estimates flood risk; only a person dispatches a rescue team.

1. **Forecast:** every morning at 09:30 Bangladesh time, cron-job.org starts a GitHub Actions job. It collects rain (ERA5, GFS), river flow (GloFAS) and satellite flood observations (Copernicus GFM), scores 56 districts with the XGBoost model, and stores the forecast in MongoDB with its issue time. The web app shows the level, its source and its date.
2. **Rescue:** a citizen sends an SOS with no account. It is saved at once. An optional AI briefing, with personal details removed, summarises it for moderators. Teams are ranked by rules (distance, skills, urgency), and a moderator confirms every assignment.

## Key figures (18 December 2026)

| | |
|---|---|
| Test years 2023–24 | ROC-AUC 0.936 · PR-AUC 0.460 (best simple rule 0.420) |
| Danger alerts | 60% correct in 2023–24, 75% in 2025 |
| Floods caught at Danger | 46 of 109 (2023–24) |
| Coverage | 56 of 64 districts, one day ahead, district level |
| Codebase | 334 commits · 129 API endpoints · ~55,000 lines · 1,009 backend tests |

Main limitation, stated first: the model is strongest where flooding is already developing. It catches few brand-new floods at Danger level. Rokkha is not an official warning service: in danger call 999, for flood information 1090.
