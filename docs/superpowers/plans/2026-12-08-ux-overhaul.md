# Rokkha UX overhaul: simple, connected, professional

Date: 2026-12-08 · Branch: `ux-overhaul` (from `younus` at d51266b) · Feature freeze 20 Dec · Judges 26 Dec 2026

Status: decisions answered 2026-12-08 (see section 4). **Phase 1 done** (scenario service, shared store, single
definitions). **Phase 2 done** (11 bugs). **Phase 3 done** (MASTER.md, five text sizes, shared components); Phase 4 next.

Answers: (1) three levels, **but the map fill blends smoothly by chance** ("flow mix"), words stay three levels;
(2) demo day 14 July 2026; (3) one Rescue panel, and anything no longer used is deleted rather than kept for old
links; (4) Expert view.

## 0. Baseline (before any change)

| Check | Result |
| --- | --- |
| `npx tsc --noEmit` | clean |
| `npx playwright test --project=unit` | 33 / 33 pass |
| `pytest` (Backend) | 555 pass, **1 fails**: `test_api_satellite_observations.py::test_rows_are_valid_shares_in_date_order` expects a monsoon month and gets `2026-12-04`. It depends on the calendar date and existed before this work. |
| `next build` | OK. Every route loads **229 kB** of JS at first (88 kB shared). `/hydro` and `/satellite` are 88 kB because they only redirect. |
| Lighthouse (mobile preset, production server) | `/`: perf 82, a11y 100, LCP 1.1 s, TBT 720 ms, CLS 0 |
| | `/map`: **perf 42**, a11y 100, **LCP 9.0 s, TBT 7.9 s**, CLS 0.005 |
| | `/rescue` (login gate): **perf 61**, a11y 100, **LCP 7.4 s**, TBT 580 ms, CLS 0 |
| Console | Every route logs 404s locally, because the local backend has no prediction or alert rows. Production has them. |

The "before" screenshots are in `docs/ux-overhaul/before/`, 11 routes × 360/768/1440 px. The `help` shots show the Get help sheet opened from Home.

## 1. What is wrong today, in one paragraph

The same idea is defined several times and the copies disagree:

- **Flood level:** the citizen map uses four levels (Normal, Watch, Warning, Severe Warning), the model and backend use three (`none`, `watch`, `alert`), and the rescue map works from probability.
- **Distance:** computed by `haversineMeters`, `haversineM`, `haversineKm` and `km`.
- **Priority and needs:** defined in both `rescueSim.ts` and `rescueLabels.ts`.
- **The demo world:** built twice, by `buildScenario()` inside the 3,700-line `FloodMapExplorer.tsx` and by `demo_world.py` on the server.
- **The day:** each screen picks its own.

So Home, the map, Warnings and the rescue panel can each show a different picture of the same district on the same day. Phase 1 fixes this first, because every later phase depends on it.

## 2. Phases (order kept from the brief)

| Phase | What | Done when |
| --- | --- | --- |
| 1 | `Backend/app/modules/scenario/` owns the day, district levels and chance, satellite, rain, rivers, shelters, hazards, people and teams. A single demo/live switch. Snapshot fallback via `build_snapshot.py`. A frontend store for `day` and `district` kept in the URL (fixes `void onChangeTargetDate`). One `levels.ts`, `priority`, `needs`, `names` and `geo.ts` (distance/ETA); the copies are deleted. | A backend test and an e2e test show the same level and counts for one day and district on Home, Map, Warnings, District report and Rescue. |
| 2 | The eleven bugs, each with a test where one can exist. | Each bug is reproduced, then shown fixed. |
| 3 | `design-system/rokkha/MASTER.md` plus the shared components (PageHeader, StatusCard, LevelBadge, BigAction, StatTile, ListRow, BottomSheet, MapShell, Legend, DemoBanner, skeleton/empty/error). | Components are used by at least one screen; contrast is checked. |
| 4 | Screens: navigation, Home, Flood map, Warnings, District report, Get help, **Rescue panel**, How it works. | Screens are verified at 360/768/1024/1440 in EN and BN with a clean console. |
| 5 | A single `RokkhaMap` base for FloodMapExplorer, CommandMap and DistrictDetailMap (Leaflet removed). | All three maps run on it. |
| 6 | Split large files, give pages their own routes, delete dead components, write ADRs. | No file over ~600 lines in `components/`. |
| 7 | Performance and a11y: lazy MapLibre and charts, compress `hero.png` (2.2 MB) and `assets/map.png` (1.1 MB), keyboard and axe. | LCP < 2.5 s, INP < 200 ms, CLS < 0.1, Lighthouse ≥ 90. |

If time runs short, keep this order: 1 → 2 → Rescue panel → Flood map and Get help → the rest.

### Phase 1 shape (for review)

```
Backend/app/modules/scenario/
  clock.py      fixed simulated monsoon day (demo) | real Dhaka today (live)
  levels.py     probability -> low | get_ready | danger | no_data  (one place)
  world.py      port of buildScenario() + demo* : district levels per day,
                satellite (observed, does NOT move with forecast day), rain, rivers
  derived.py    shelters, road hazards, people, teams  <- from district levels
  snapshot.py   fallback: load the build_snapshot.py output when the DB is empty
  router.py     GET /scenario?day=&district=  -> one JSON every screen reads
Frontend/src/lib/{levels,geo,names,needs}.ts   single definitions
Frontend/src/state/scenario.ts                 day + district store, synced to ?day=&district=
```

`demo_world.py` reads people and teams from `scenario/derived.py` instead of making its own. The privacy rules in `operations/people.py` and the access rules in `access.py` stay where they are and keep running on top. Real SOS rows are never added into demo totals: the counts carry `source: "real" | "demo"` and are summed apart.

## 3. Wireframes

Theme stays Earth & Emerald:

- warm ivory page, forest ink, emerald primary;
- red, amber and sage only for flood level;
- Manrope headings, Inter text, Noto Sans Bengali.

### 3.1 Home (phone first, 360 px)

```
┌──────────────────────────────────┐
│ [logo] Rokkha        EN|বাং  ☰   │
├──────────────────────────────────┤
│ ⓘ Demo day: 14 Jul (simulated)   │  <- one DemoBanner, only in demo
├──────────────────────────────────┤
│ Your area                        │
│ ┌──────────────────────────────┐ │
│ │ ▲ GET READY   Netrakona Sadar│ │  LevelBadge: icon + word + colour
│ │ Water may rise in 1–2 days.  │ │
│ │ [ Check my place  → ]        │ │  BigAction (primary)
│ └──────────────────────────────┘ │
│                                  │
│ [ 🆘 Get help now ]               │  BigAction (danger-styled)
│ Call 999 · Flood info 1090       │  always visible
│                                  │
│ Across Bangladesh today          │
│ ┌────────┬────────┬────────┐     │
│ │ 6      │ 14     │ 44     │     │  StatTile x3 (same numbers as map)
│ │ Danger │GetReady│ Low    │     │
│ └────────┴────────┴────────┘     │
│ [ Open flood map → ]             │
│                                  │
│ Rokkha is not an official        │
│ warning. Follow BWDB / DDM.      │
└──────────────────────────────────┘
At 1440: the area card and the national tiles sit side by side; the hero image goes
below the fold, compressed and lazy-loaded.
```

### 3.2 Flood map (1440 and 360)

```
1440
┌────────────────────────────────────────────────────────────────────────┐
│ nav                                                                    │
├───────────────────┬────────────────────────────────────────────────────┤
│ ◀ 12 13 [14] 15 ▶ │                                                    │
│  Today ▸ forecast │                MAP (country fit, padded)           │
│───────────────────│            districts coloured by 3 levels          │
│ Answer card       │                                                    │
│ ▲ GET READY       │                                    [+][-][⌂]       │
│ Netrakona         │                                                    │
│ Chance of flood   │                                                    │
│ in 2 days: 41%    │                                                    │
│ Nearest shelter   │                                                    │
│ 1.2 km  [Route]   │                                                    │
│ [Details ▾]       │ Legend: ■ Danger ■ Get ready ■ Low ▨ No data       │
│───────────────────│                                                    │
│ ☐ Expert view     │  <- satellite, rain, rivers layers only here       │
└───────────────────┴────────────────────────────────────────────────────┘

360: full-screen map; day stepper at the top; the answer card is a BottomSheet
(peek = level + place + one action, drag up for Details). Expert view lives in the
sheet's menu.
```

### 3.3 Rescue panel (1440, staff)

```
┌────────────────────────────────────────────────────────────────────────────┐
│ Rescue panel   [ Command ] [ Requests ]        ⓘ Demo data     ☰ Menu      │
│                                          (Chat · Settings · Facilities ·   │
│                                           Approvals · Live view)           │
├──────────────────────┬──────────────────────────────┬──────────────────────┤
│ Who needs help now   │                              │ Selected             │
│ [search] [All|Mine]  │                              │ Netrakona Sadar      │
│ ──────────────────── │                              │ ● 101 people         │
│ ● DANGER 101 people  │     MAP                      │   no team yet        │
│   Netrakona Sadar    │   clustered people (count)   │ needs: boat, food    │
│   no team · 1.3 km   │   one team marker style      │                      │
│ ● DANGER  42 people  │   routes: ── safe            │ Best team            │
│   Sunamganj Sadar    │           ╌╌ risky           │ Brahmaputra Response │
│   team on the way    │           ✕✕ blocked         │ 1.3 km · has boat    │
│ ▲ GET READY 18 ...   │   each with a word label     │ Route: risky ╌╌      │
│ ...                  │                              │                      │
│ ──────────────────── │                              │ [ Send team ]        │
│ Teams (12)  ▸        │                              │ ┌ Confirm ─────────┐ │
│                      │                              │ │ Send Brahmaputra │ │
│                      │                              │ │ Response to      │ │
│                      │                              │ │ Netrakona Sadar? │ │
│                      │                              │ │ [Cancel] [Send]  │ │
│                      │                              │ └──────────────────┘ │
│                      │                              │ AI suggestion 1 of 4 │
│                      │                              │ "Netrakona Sadar:    │
│                      │                              │ 101 people, no team.  │
│                      │                              │ Send Brahmaputra     │
│                      │                              │ Response (1.3 km,    │
│                      │                              │ has a boat)?"        │
│                      │                              │ [Skip] [Use this]    │
└──────────────────────┴──────────────────────────────┴──────────────────────┘
Read-only (Live view / non-moderator): the same screen with no Send/Recall/Use
buttons and no private details. People's names, phones and exact points stay
hidden, as access.py and people.py require today.
Requests tab = today's SOS board, same left/right pattern.
Phone (<768): map full screen, queue as BottomSheet, selected item replaces the
sheet content, Send opens the confirm step.
```

## 4. Decisions to confirm (please answer before Phase 1)

1. **Three plain flood levels.** These are Low risk, Get ready and Danger, plus No data. They match the model's `none`, `watch` and `alert` exactly. The citizen map's "Warning" and "Severe Warning" both become Danger. Low risk is never called "safe".
2. **A fixed simulated monsoon day.** Suggestion: **14 July 2026**, labelled "Demo day: 14 Jul (simulated)" everywhere. The day stepper shows two days before and five forecast days after. In live mode the day is the real Dhaka today, and the demo label disappears.
3. **Merge Moderator panel and Live missions map** into a single Rescue panel with tabs **Command** and **Requests**. The read-only live view is the same Command screen without buttons. `?view=live` keeps working and opens it.
4. **Map layers behind "Expert view".** Citizens see only the flood level map and an answer card. Satellite, rain, rivers and the other layers sit behind an "Expert view" switch, off by default. Old links that name a layer turn it on.

## 5. Working rules for every phase

- Small commits on `ux-overhaul`. Never commit to `production`.
- After each phase:
  - tsc, unit, backend tests and build;
  - browser check at 360, 768, 1024 and 1440 px in EN and BN, with the console checked;
  - before/after screenshots;
  - a report with the changes and weak spots, and a clickable local preview.
- No new libraries, colours, gradients, dark mode or glass. The sign-in is kept as it is.
