# Rescue Command Centre (moderator mode) — design

Date: 2026-12-07 · Branch: `younus` → PR into `production`

## 1. Intent and why

Rokkha's rescue panel is for NGOs and volunteers who work in floods: they rescue people and bring food,
water and medicine. Today these groups work blind. Several teams end up in the same village while another
area that needs more gets nothing, because nobody sees the whole picture.

This project turns the rescue panel into a **shared command centre**:

- a **moderator** sees every team, every person in need and how well each area is served, on one live,
  interactive map, and directs teams with a click;
- teams and the moderator **talk in a built-in chat** (to one team or to all);
- **AI suggestions** point out under-served areas and which team should go;
- **anyone** can open a public, read-only view of what is happening (missions, teams on the move, which
  areas are covered), without seeing victims' private details.

Success: no area is served twice while another is missed, and the moderator can see that at a glance.

This is **part 1 of 3**. Part 2 (any NGO, influencer or volunteer signs up as a team, many groups on one
map) and part 3 (donations to chosen teams) are later projects and are **out of scope here**, except that
the data model must not block them.

## 2. Goals, non-goals, anti-goals

**Goals**

1. Moderator mode inside `/rescue`: full-screen map with floating panels (layout "A", chosen by the user).
2. Real, shared actions through the backend: approve volunteers, send a team somewhere, team status
   changes, chat messages, real citizen SOS.
3. A simulated "demo world" on top (moving demo teams, simulated people in need), so the map always looks
   alive in demos; clearly labelled "demo", switchable off.
4. Coverage view: areas coloured by how well they're served (red under-served, amber help on the way,
   green covered).
5. AI suggestions the moderator can accept with one click ("Send").
6. Public read-only "live missions" view.
7. Remove the old admin panel from the frontend.

**Non-goals (this project)**

- Self sign-up of NGOs/influencers as teams, organisation management (part 2).
- Donations or any money handling (part 3).
- Continuous GPS tracking from phones, websockets / instant push.
- Training a new ML model.

**Anti-goals (a failure even if it works)**

- Victims' exact locations, names, phone numbers or notes visible to the public or to unapproved accounts.
- Simulated data that can be mistaken for real (a judge or NGO must always be able to tell demo from real).
- Breaking the live citizen portal or the live backend (Render redeploys on every push to `production`).
- A map that feels slow or janky; it must zoom and pan as smoothly as "Check your safety".

## 3. Constraints (from the project as it is)

- **Frontend**: Next.js 14 portal in `Frontend/` (branch `production`, deployed to Vercel by
  `.github/workflows/deploy-frontend.yml`). Maps use **MapLibre GL** (`maplibre-gl`), as in
  `components/map/FloodMapExplorer.tsx` ("Check your safety") and `components/rescue/MissionMap.tsx`.
  Bangladesh-only bounds `[[87.4,20.3],[93.3,26.9]]` and the outside-country mask (`loadMask`) already exist.
  English/Bangla text throughout (`tr(en, bn)` pattern, `toBnNum`).
- **Backend**: FastAPI + MongoDB Atlas (Motor), modules under `Backend/app/modules/`. Hosted on Render free
  plan (sleeps when idle; no reliable long-lived connections; no background workers).
- **Read-only guard**: the live server runs `PUBLIC_READ_ONLY=true`; non-GET requests are blocked unless the
  path is in `READ_ONLY_ALLOWED` in `Backend/app/main.py`. New write routes must be added there and must
  check the login themselves.
- **Existing rescue model** (`modules/rescue`): SOS requests with statuses
  `available → accepted → en_route → arrived → in_progress → completed / cancelled`, a primary team, support
  teams, history steps. Teams: `{id, name, organization, created_at}`; accounts have `team_id`.
  Routes: `/sos/*`, `/admin/teams`, `/admin/users/{id}/team`.
- **Accounts**: roles `user | rescuer | admin`; status `active | suspended`; one-click demo login
  (`POST /auth/demo`, roles rescuer/admin/user, flag `DEMO_LOGIN_ENABLED`); demo team "Rokkha Demo Rescue Team".
- **Routing**: public OSRM (table + route), straight-line fallback (`services/routing`).
- **Existing simulator**: `Frontend/src/lib/rescueSim.ts` (seeded survivors per area + day, triage,
  `planMissions`) used by the single-team Mission map. Keep it working for that tab.
- **Boundaries**: `Backend/data/boundaries/bangladesh_upazilas.geojson` (upazila polygons, 2026-11) and the
  64 districts are available for grouping by area.
- Workflow: work on branch `younus`, PR into `production`; update `Backend/readme.md` and
  `Backend/docs/FRONTEND_API_GUIDE.md`; full pytest suite must pass; `npm run build` before pushing (never
  while the dev server on :3200 runs from the same folder).

## 4. Approaches considered

| | Approach | Trade-off |
|---|---|---|
| 1 | Everything simulated in the browser | Fastest, great demo, but moderator orders never reach a team: does not solve the problem. |
| **2** | **Real actions on a simulated, moving map** | **Chosen by the user.** Every human action is stored and shared; a demo world keeps the map alive; real data takes over as teams use it. More work than 1. |
| 3 | Fully live (phone GPS stream + websockets) | Most "real", but Render free plan is a poor fit and much more phone-side work. Later, if ever. |

## 5. Decided by the user

- Moderator mode lives in the rescue panel; **the old admin panel is removed** ("we don't need it anymore").
- Layout **A**: full-screen map, floating collapsible panels (teams list, chat, AI tip bar, top stats bar).
- Approach **2** (above).
- The moderator approves volunteers/teams before they can take missions or see victim details.
- Anyone can see a public view of what is happening: missions, teams moving toward a place, teams already
  in an area. Teams can be shown with dummy data and animation for now.
- The map must be impressive and very easy to zoom into a specific area — similar in feel to "Check your
  safety", not a copy.
- AI/ML should make coordination "logical and efficient"; the moderator keeps the final say.

## 6. Design

### 6.1 Roles and who sees what

| Who | Sees | Can do |
|---|---|---|
| Public (no login, or citizen) | Public live map: teams (position, moving/on site/returning, team name), areas coloured by coverage, counts ("18 people need food here"), no individual victim pins or details | Nothing (read-only); citizens still use SOS as today |
| Pending volunteer (rescuer account not yet approved) | Same as public + "waiting for approval" banner | Nothing on missions |
| Approved team member (`rescuer`, active, in a team) | Everything the existing rescue panel shows, plus: their team's current order, team chat + all-teams channel, people in need with details | Accept/progress SOS (as today), set own team status, chat |
| Moderator (`admin` role, shown everywhere as **"Moderator"**) | Everything | Approve/suspend accounts, create teams and put people in them, send any team anywhere, recall a team, chat to one/all teams, accept AI suggestions, switch demo world on/off |

Builder's note — **my call**: keep the stored role value `admin` and only rename it in the UI, so live
accounts and every `require_role("admin")` check keep working. New registrations as `rescuer` get status
**`pending`** (new value next to `active | suspended`) until a moderator approves them; existing accounts
are unaffected.

### 6.2 The moderator screen (layout A)

```
┌ Rokkha · Moderator ─ 12 teams active · 3 areas under-served · 41 open requests ─ [Demo world ●] [Public view] ┐
│ ┌ Teams ───────┐                                                          ┌ Chat · All teams ───┐ │
│ │ ● BDRCS Boat 2  en route   │            full-screen MapLibre map        │ Jaago: 40 packs left│ │
│ │ ● Jaago Vol.    en route   │   areas tinted red/amber/green             │ You → Jaago: go Char│ │
│ │ ● As-Sunnah     on site    │   team badges glide along road routes      │ [All ▾] [type…] [→] │ │
│ │ ● Team 7        returning  │   pulsing pins = people in need            └─────────────────────┘ │
│ │ Pending approval (2) ▸     │                                                                   │
│ └────────────────────────────┘ ┌ ✨ AI: Char Bhadrasan has 18 waiting, no team. Send Jaago (4.1 km, food)? [Send] [Skip] ┐ │
└──────────────────────────────────────────────────────────────────────────────────────────────────┘
```

- **Map** (new component, e.g. `components/rescue/CommandMap.tsx`), MapLibre, same base style family and
  Bangladesh mask as "Check your safety" but its own look:
  - Coverage layer: upazila polygons filled by coverage state (red / amber / green / none), opacity grows
    with zoom-out; at high zoom fades so streets show. Hover = tooltip; click = area card (needs by type,
    teams there/coming, "Send a team here").
  - Teams: round badge with initials + team colour (logo image later, part 2); status ring (en route blue,
    on site green, returning grey); a moving team glides along its route polyline; the remaining route is
    drawn dashed and animated.
  - People in need: clustered at low zoom (count bubbles), individual pins at high zoom, coloured by triage
    priority (reuse `PRIORITY_STYLE`); critical ones pulse. Real SOS and demo people look the same except a
    small "demo" tag.
  - Smooth zoom: fly-to on any list click, "zoom to area" on area cards, double-click zoom, scroll zoom,
    fit-to-all button.
- **Floating panels** (collapsible, remember state in localStorage): Teams (+ "Pending approval" section
  with Approve / Reject), Chat, AI tip bar (bottom), top stats bar. On phones the panels become a bottom
  sheet with tabs.
- **Direct a team**: select a team → click a person, an area or any map point → confirm card shows road
  distance and ETA (OSRM) → "Send". Also drag-free alternative: area card → "Send a team here" → pick from
  list sorted by AI score. "Recall" sends a team back to base.
- The existing tabs remain for team members: **Mission map** and **Live SOS board**. Moderators get a third
  tab **Command centre** (default for them). All tabs show the same shared data (see 6.10).

### 6.3 Public live view

A read-only version of the same map at `/rescue` for visitors who are not logged in (and a nav item
"Live missions"): coverage layer, team badges moving, area counts, no individual people, no chat, no
actions. Banner: "Live view · demo teams are marked". Uses a separate public endpoint that returns only
aggregated, non-personal data.

### 6.4 Backend additions (new module `modules/operations`, prefix `/ops`)

Add `"/ops/"` to `READ_ONLY_ALLOWED`; every write route requires a login and checks role/team itself.

**Team state** (extend the `teams` collection; existing teams get defaults):

- `color`, `capabilities: list["boat" | "medical" | "food_water" | "evacuation"]`
- `base: {lng, lat}` (where the team starts / returns)
- `status: "available" | "en_route" | "on_site" | "returning" | "offline"`
- `position: {lng, lat, at}` — last known position
- `order: {target: {kind: "sos" | "demo_person" | "area" | "point", ref, lng, lat, label}, route: [[lng,lat]…], distance_m, eta_s, started_at, by}` or `null`
- `demo: bool`

Position on the map is **computed, not streamed**: while `en_route`, position = point along `order.route`
at `(now − started_at) / eta_s`; on arrival → `on_site`; `returning` likewise toward `base`. Real teams can
also press "I'm here" / status buttons on their phone (optionally sending the phone's location once), which
overwrites `position`. Demo teams advance through `en_route → on_site (n min) → returning → available` and
pick new demo targets **lazily when the state is read** (no background job needed on Render), as a
deterministic function of time, so every viewer sees the same thing.

**Demo world** (backend, deterministic, seeded by area + day): ~8 demo teams with Bangladeshi-NGO-style
names marked demo, and simulated people in need across a few flood-hit operating areas (reuse the areas and
generation rules of `rescueSim.ts`, ported to Python so moderator, teams and public see the same world and
the AI can score it). Switch: setting `DEMO_WORLD_ENABLED` (default on) plus a moderator toggle stored in
the DB. **My call**: generate in the backend instead of the browser, because the shared view and the AI
need one source of truth. The Mission map tab switches from the browser simulator (`rescueSim.ts`) to this
shared data (6.10); `rescueSim.ts` keeps only its helpers (triage styles, planning) or is retired.

**Routes** (names indicative):

- `GET /ops/state?since=` — moderator/team view: teams (with computed positions), people in need (real SOS
  + demo, with details per viewer rights), area coverage, latest suggestions. Polled every ~5 s.
- `GET /ops/public` — public, aggregated: teams (name, colour, status, position, demo flag), area coverage
  and counts only.
- `POST /ops/teams/{id}/order` (moderator) — send to target; backend fetches the OSRM route (fallback:
  straight line) and stores it. If the target is a real SOS, also accept it for that team through the
  existing SOS service so the SOS board stays consistent.
- `POST /ops/teams/{id}/recall` (moderator), `POST /ops/teams/me/status` (team member: on site / returning /
  available / I'm here + optional location).
- `PATCH /ops/teams/{id}` (moderator) — colour, capabilities, base.
- `GET /ops/accounts/pending`, `POST /ops/accounts/{id}/approve | reject` (moderator).
- Chat: `GET /ops/chat?channel=&after=`, `POST /ops/chat` `{channel, text}`; channels `all` and
  `team:{id}`; moderator can post to any, a member to `all` and own team. Max 1,000 chars, stored with
  sender name/team/time. Demo teams post short automatic messages on their status changes ("Reached Char
  Bhadrasan, 12 people", "Returning, out of food").
- Team/account management that the old admin panel did and the moderator still needs (create team, put an
  account in a team, suspend) keeps using the existing `/admin/teams` and `/admin/users/*` routes.

### 6.5 Coverage and AI suggestions

Computed in the backend on each `/ops/state` read (cheap: tens of teams, hundreds of people).

- **Unit**: upazila (polygon lookup of each person / team).
- **Need score** per area = Σ over waiting people of priority weight (critical 5, urgent 3, standard 1)
  × vulnerability bonus (children/elderly/pregnant/disability +50%) × flood-risk factor from today's
  district prediction (existing prediction module; 1.0 if none).
- **Help score** = teams on site (1.0 each) + teams en route (0.6 each, scaled by ETA) matched to the need
  types they can serve (capabilities).
- **State**: red if need > 0 and help ≈ 0 relative to need; amber if help is coming but below need; green if
  help ≥ need; none if no need. Also flag **over-served** areas (help ≫ need) — the "three teams in the same
  village" case.
- **Suggestions** (max 3 shown): for the top red areas, rank available (or over-served, on-site) teams by
  road time (OSRM table) and capability match; text explains why ("18 waiting, no team; Jaago is 4.1 km
  away and carries food"). "Send" = `POST /ops/teams/{id}/order`. "Skip" hides it for 10 minutes.
- Described honestly in the UI and readme as **"AI-assisted scoring"** (rules + our flood forecast + road
  distance), not a trained model.

### 6.6 Removing the old admin panel (frontend)

Delete the `/admin` route, `AdminConsole`, `AdminPanel`, `components/admin/*`, the "Admin Control Centre"
menu item, and rename the demo entry "Administrator" to **"Moderator"** (enters `/rescue` in Command
centre). Pending-account approval, teams and members move into the moderator's Teams panel.

**Agreed with the user**: a small **"More" menu** in the moderator screen keeps only
**Facilities** (add / edit shelters and places — reuse the existing places form from `AdminPanel`
`placesOnly`, moved into a rescue component) and **Close a fake or duplicate SOS** (existing
`POST /sos/{id}/close`). Data sources, ingestion runs, system health, audit log, analytics and the
announcements list get no UI for now; their backend routes stay in place so they can come back.
Posting a new announcement to citizens is a "Public" option in the chat's channel picker that posts
through the existing announcements route.

**Agreed with the user — the one-click demo Moderator is limited.** An account entered through
`POST /auth/demo` (flag it on the account/session, e.g. `demo: true`) is a *demo moderator*: it can see and
direct **demo teams and demo people only**; real SOS appear only as anonymous pins (no name, phone, notes,
exact address); it cannot approve/suspend accounts, change real teams, toggle the demo world, post to the
Public channel, use Facilities or close SOS. Its chat messages go to a demo-only channel. Real moderators
log in with a real `admin` account and have full rights. Every `/ops` route and the reused `/admin` and
`/sos` write routes enforce this server-side, and tests cover it.

### 6.7 Decisions from the builder review (my calls, check them)

- **Demo and real stay apart.** Demo teams serve only demo people; real coverage and real suggestions
  count only real teams. `/order` refuses a demo team → real SOS (and a real team → demo person is
  allowed, for practice). An area with an unanswered real SOS stays red even if demo teams sit there.
- **Real teams without a known position** are listed in the Teams panel but not drawn on the map until the
  moderator sets a base or the team reports a position. Setting a base is part of team setup (also used
  for recall and ETA).
- **Real SOS without GPS** (district + typed place only) are placed at the upazila centroid when the typed
  upazila matches a polygon name, else the district centroid, drawn with an "approximate location" style.
  They count toward that area's coverage.
- **Approving a volunteer** requires choosing a team or "create a new team" in the same dialog
  (`POST /ops/accounts/{id}/approve {team_id | new_team}`). A `pending` account can log in and sees the
  "waiting for approval" banner; `suspended` stays refused.
- **Team status drives the linked real SOS** through the existing SOS service: on site → `arrived`;
  team marks done → `completed`; recall before arrival → SOS released (`unable_to_reach`, note "recalled
  by moderator").

### 6.8 Errors and edge cases

- OSRM down → straight-line route + "approximate" tag; never block sending.
- Two moderators send the same team → last write wins; the team card shows who sent it and when.
- Sending a team to an SOS that another team already accepted → 409 with the current owner; UI offers
  "send as support" (existing support flow).
- Backend asleep (Render cold start ~30–60 s) → map shows the last state with a "reconnecting" badge.
- Demo world off → only real data; if there is none, an empty-state card explains how teams join.

### 6.9 Testing

- Backend: pytest for order/recall/status transitions, computed positions over time, demo world determinism
  (same seed → same world), coverage states incl. over-served, suggestion ranking, visibility rules (public
  endpoint never returns personal fields; pending accounts get nothing), chat permissions, read-only guard.
- Frontend: `npm run build` + lint; manual browser check with Playwright: moderator flow (approve, send,
  chat), team view, public view, phone width.

## 7. Left to the builder

Exact component split and file names; colours and animation timings; polling interval (4–6 s); how many
demo teams/people; OSRM request batching and caching; pagination of chat; Bangla wording (keep tone of the
existing UI); clustering settings.

### 6.10 One shared picture: everything stays in sync (asked for by the user)

The Live SOS board, the Mission map, the Command centre and the public view are **four views of the same
backend data**. A change in any one shows up in all the others within one refresh, for every viewer:

- A citizen sends an SOS → it appears on the board, as a pin on the Mission map and the Command centre,
  and in the area counts of the public view.
- A team accepts / updates / releases an SOS on the board → the pin's colour and status, the team's badge
  and route, and the area colour change on every map.
- A moderator sends or recalls a team on the Command centre → the SOS (if real) changes status on the
  board, and the team sees its new order on its Mission map and board.
- A team presses "on site" / "done" → the linked SOS moves to `arrived` / `completed` (6.7).

How:

- **One source**: `GET /ops/state` returns teams, people in need (real SOS + demo), coverage and
  suggestions; the board keeps using `GET /sos` (same collection). Every write goes through one service
  layer so the SOS record and the team record are updated together (same request, in a fixed order; if
  the second update fails, the first is rolled back or the request returns an error and nothing is
  half-applied).
- **One client store**: the rescue page holds a single shared state (one polling loop, ~5 s, paused when
  the tab is hidden) that all tabs read; switching tabs never shows stale data.
- **Instant after your own action**: after any write, the page refetches immediately instead of waiting
  for the next poll, and shows the change optimistically until the server confirms.
- **Change marker**: `/ops/state` and `/sos` return a `version` (latest `updated_at` across SOS, teams and
  chat); the client asks with `?since=version` and gets `304 Not Modified` / an empty diff when nothing
  changed, keeping polling cheap on Render.
- Tests: a backend test per sync path above (write via one route, read via the others).

### 6.11 Core first, extras one click away (asked for by the user)

The features that decide whether a mission succeeds are always in front of the user. Everything that
helps but isn't needed every minute is folded away and opens with one click. Plain words, one main
action per card, the same colours everywhere (red = needs help, amber = help coming, green = covered).

**Moderator — always visible**

- The map: area colours, team badges moving, people pins.
- Top bar with three numbers only: areas needing help · people waiting · teams active.
- The single most important AI suggestion with **Send** (a "+2 more" link opens the others).
- When something is clicked: one card with the facts and **one main button** ("Send a team",
  "Recall", "Send support").
- A chat button with an unread count (the chat itself opens on click).
- A small "Pending approval" badge when volunteers are waiting.

**Moderator — one click away**

- Full team list (closed by default to one line: "12 teams · 5 moving · 4 on site · 3 returning").
- Chat panel, other suggestions, pending-approval list.
- Team settings (colour, abilities, base), filters (real/demo), map legend.
- Settings menu (⋯): demo world on/off, public view link, More → Facilities, Close a fake SOS.

**Team member — always visible:** my current order (where, how far, who sent it) with big status
buttons (On site · Done · Returning), the map with my route. **One click away:** the full SOS board,
chat, other teams, history.

**Public — always visible:** the map with area colours and teams, three numbers, a one-line legend.
**One click away:** area details (needs by type, teams there) on tap.

On phones the always-visible items stay; the one-click items move into a bottom sheet.
