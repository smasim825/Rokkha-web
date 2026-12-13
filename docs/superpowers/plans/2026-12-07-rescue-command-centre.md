# Rescue Command Centre Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn `/rescue` into a shared command centre: a moderator directs real and demo teams on one live MapLibre map with coverage colours, chat and AI-assisted suggestions; the SOS board, Mission map, Command centre and a public view all show the same backend data; the old admin panel is removed.

**Architecture:** New backend module `Backend/app/modules/operations` (prefix `/ops`) owns team state, orders, demo world, coverage/suggestions, chat and the shared `/ops/state` snapshot; it writes SOS changes only through `modules/rescue/service.py`. Team positions are computed from stored orders and time (no streaming, no background jobs); the demo world is deterministic and advanced lazily on read. The frontend gets one polling store (`useOpsState`) that every rescue tab reads.

**Tech Stack:** FastAPI, Motor/MongoDB, pytest (local Docker Mongo on :27018); Next.js 14, TypeScript, MapLibre GL, Playwright (`test:unit`, `test:e2e`).

**Spec:** `docs/superpowers/specs/2026-12-07-rescue-command-centre-design.md` (read it with this plan).

## Global Constraints

- Work in `/home/younus/Rokkha/.worktrees/younus` on branch `younus`; finish with a PR `younus` → `production`. Never commit to `main` or `production`.
- Backend tests: `cd Backend && pytest -q` (needs Docker container `rokkha-test-mongo` on 127.0.0.1:27018). The full suite must pass before every commit that touches `Backend/`.
- Every new non-GET route lives under `/ops/` and `"/ops/"` is added to `READ_ONLY_ALLOWED` in `Backend/app/main.py`; each write route checks login and rights itself.
- Stored role stays `admin`; the UI says **"Moderator"** everywhere (English) / **"মডারেটর"** (Bangla).
- Demo accounts are those whose email ends with `@demo.rokkha.app` (`DEMO_ACCOUNTS` in `accounts/service.py`). A demo moderator sees/directs demo teams and demo people only.
- Demo and real never mix: demo teams don't count as help for real people; `/order` refuses demo team → real SOS (409).
- Public data never contains: requester name, phone, notes, exact address/place text, exact coordinates of a person, account emails.
- Polling interval 5 s, paused when `document.hidden`; refetch immediately after any own write.
- All new UI text has English and Bangla (`tr(en, bn)` pattern, `toBnNum` for numbers).
- Map: MapLibre, Bangladesh-only bounds `[[87.4,20.3],[93.3,26.9]]`, reuse `loadMask` from `components/map/geoData`.
- Coverage weights: priority critical 5, urgent 3, standard 1; vulnerability (children/elderly/pregnant/disability) ×1.5; en-route team counts 0.6, on-site 1.0; max 3 suggestions; "Skip" hides a suggestion 10 minutes.
- UI wording for the AI: "AI-assisted scoring" / "এআই-সহায়ক মূল্যায়ন" — never "trained model".
- Never run `npm run build` in `Frontend/` while the dev server (port 3200) runs from that folder: stop it first (`fuser -k 3200/tcp`) or build in a temporary copy.
- UI layout follows spec 6.11 "Core first, extras one click away": only the listed core items are visible by default; everything else is collapsed and opens with one click. Every card has one main button.
- Each backend task appends its routes to `Backend/docs/FRONTEND_API_GUIDE.md`; Task 15 updates `Backend/readme.md`.

## Review Focus

1. **Render cold start / backend unreachable mid-session** — the map keeps the last state, shows a "reconnecting" badge, and writes show an error instead of silently vanishing. Test: Task 10 unit test `keeps last state and flags offline when fetch fails`.
2. **Two moderators (or moderator + team) acting on the same SOS at once** — second action gets 409 with the current owner and the UI offers "send as support"; nothing half-applied. Test: Task 4 `test_order_to_sos_taken_by_another_team_conflicts_and_changes_nothing`.
3. **Real SOS with no GPS and an upazila text that matches nothing** — placed at district centroid, `approximate: true`, still counted. Test: Task 6 `test_sos_without_gps_and_unknown_upazila_uses_district_centroid`.
4. **Clock/route edge cases for computed positions** — order with `eta_s = 0`, route of one point, `now` before `started_at` → no crash, position = start or target. Test: Task 2 `test_position_handles_zero_eta_and_single_point_routes`.
5. **Demo moderator reaching real data through old routes** (`/admin/*`, `/sos/{id}/close`, announcements) — refused with 403. Test: Task 8 `test_demo_moderator_is_refused_on_real_admin_routes`.

---

## File Structure

**Backend — new module `Backend/app/modules/operations/`**
- `__init__.py`
- `access.py` — who the viewer is (`viewer_kind`), demo detection, rights checks.
- `geo.py` — `position_along`, haversine, area lookup (upazila pcode) and approximate centroids.
- `teams.py` — team document defaults, computed view of a team at time `now`, arrival transitions.
- `demo_world.py` — deterministic demo people and demo teams, lazy lifecycle.
- `orders.py` — send / recall / team status, kept in sync with SOS via `rescue.service`.
- `coverage.py` — need/help scores, area states, suggestions (pure functions).
- `chat.py` — messages, channels, rights, synthesized demo messages.
- `snapshot.py` — builds `/ops/state` and `/ops/public` (visibility filter, version).
- `schemas.py` — Pydantic request/response models for all `/ops` routes.
- `repository.py` — Mongo access: `rescue_teams` extra fields, `ops_chat`, `ops_settings`.
- `router.py` — `/ops` routes.

**Backend — modified**
- `app/main.py` (router include, `READ_ONLY_ALLOWED`), `app/core/config.py` (`DEMO_WORLD_ENABLED`), `app/core/database.py` (indexes for `ops_chat`).
- `app/modules/accounts/schemas.py`, `service.py`, `router.py` (status `pending`, demo flag, `real_admins` dependency).
- `app/modules/rescue/service.py` (team-based accept/progress/release used by orders; `version`), `schemas.py` (`version` on `SosListResponse`), `router.py` (demo refusal on close).
- `app/modules/admin/router.py` (demo refusal on write routes).

**Frontend — new**
- `src/services/operations.ts` — types + API calls for `/ops`.
- `src/components/rescue/useOpsState.ts` — the shared polling store (React context provider + hook).
- `src/lib/opsGeo.ts` — `positionAlong`, interpolation for smooth badge movement (pure, unit-tested).
- `src/components/rescue/CommandMap.tsx` — the MapLibre command map (coverage, teams, people).
- `src/components/rescue/CommandCentre.tsx` — layout A: map + floating panels.
- `src/components/rescue/panels/TeamsPanel.tsx`, `ChatPanel.tsx`, `SuggestionBar.tsx`, `StatsBar.tsx`, `SendTeamCard.tsx`, `ApproveDialog.tsx`, `MoreMenu.tsx`, `FacilitiesPanel.tsx`.
- `src/components/rescue/PublicLiveMap.tsx` — read-only public view.
- `src/components/rescue/MyTeamCard.tsx` — team member's current order + status buttons.
- `tests/unit/opsGeo.spec.ts`, `tests/unit/opsStore.spec.ts`, `tests/e2e/command-centre.spec.ts`.

**Frontend — modified / deleted**
- Modify: `RescueConsole.tsx` (tabs, provider), `RescueMissions.tsx` + `MissionMap.tsx` (shared data instead of `rescueSim`), `CitizenPortalApp.tsx` (remove admin view, public live view), `site/SiteNavigation.tsx` (menu), `QuickEntry.tsx` ("Moderator").
- Delete: `src/app/admin/`, `src/components/admin/`, `src/components/AdminPanel.tsx` (after its places form moves to `FacilitiesPanel.tsx`), `src/services/admin.ts` functions no longer used.

---

## Backend

### Task 1: Pending volunteers, demo detection and the `/ops` module skeleton

**Files:**
- Create: `Backend/app/modules/operations/{__init__,access,schemas,repository,router}.py`
- Modify: `Backend/app/modules/accounts/schemas.py:122,170` (status literals), `Backend/app/modules/accounts/service.py` (register, login), `Backend/app/main.py` (include router, `READ_ONLY_ALLOWED`)
- Test: `Backend/tests/test_api_ops_accounts.py`; update `Backend/tests/test_api_accounts.py` where rescuer sign-up expected `active`

**Interfaces:**
- Produces: `access.is_demo(user: dict | None) -> bool`; `access.viewer_kind(user: dict | None) -> Literal["public","pending","member","demo_moderator","moderator"]` (`member` = active rescuer with `team_id`; an active rescuer without a team is `pending`); dependencies `access.moderator` (real or demo admin), `access.real_moderator` (admin and not demo), `access.member_or_moderator`.
- Produces routes: `GET /ops/accounts/pending` → `{accounts: [{id, name, email, created_at}]}`; `POST /ops/accounts/{id}/approve` body `{team_id: str} | {new_team: {name, organization}}` → `UserResponse` (status `active`, team set); `POST /ops/accounts/{id}/reject` → status `suspended`.

- [ ] **Step 1: Write failing tests**

```python
def test_a_new_rescuer_sign_up_is_pending_and_can_log_in(client):
    body = register(client, role="rescuer")
    assert body["user"]["status"] == "pending"
    assert login(client, body["email"]).status_code == 200

def test_moderator_lists_and_approves_into_existing_team(client):
    # real admin via conftest helper; approve with team_id → status active, team.id == team_id

def test_approve_can_create_a_new_team(client):
    # body {"new_team": {"name": "Jaago Boat 1", "organization": "Jaago"}} → team created, user in it

def test_approve_needs_exactly_one_of_team_id_or_new_team(client):
    # {} → 422 ; both → 422

def test_reject_suspends_and_suspended_cannot_log_in(client): ...

def test_demo_moderator_cannot_approve_or_reject(client):
    # POST /auth/demo {"role":"admin"} → approve → 403

def test_ops_writes_pass_the_public_read_only_guard(client, monkeypatch):
    # settings.PUBLIC_READ_ONLY = True; approve as real admin → 200 (not the guard's 403)
```

- [ ] **Step 2: Run** `pytest tests/test_api_ops_accounts.py -q` — Expected: FAIL (404 / module missing).
- [ ] **Step 3: Implement** status `"pending"` in both status literals; `register` sets `pending` when role is `rescuer`; login refuses only `suspended`. Write `access.py`, approve/reject in `router.py` (reuse `rescue.service` team creation and `accounts.repository` team assignment), include router in `main.py`, add `"/ops/"` to `READ_ONLY_ALLOWED`. Approve/reject use `access.real_moderator`.
- [ ] **Step 4: Run** `pytest -q` — Expected: all pass (fix `test_api_accounts.py` expectations for rescuer sign-up to `pending`).
- [ ] **Step 5: Docs + commit** — add the three routes to `FRONTEND_API_GUIDE.md`; `git commit -m "Ops: pending volunteers, moderator approval, /ops module"`.

### Task 2: Team state and computed positions

**Files:**
- Create: `Backend/app/modules/operations/geo.py`, `teams.py`
- Modify: `operations/repository.py`, `schemas.py`, `router.py`
- Test: `Backend/tests/test_ops_teams.py`

**Interfaces:**
- Produces: `geo.haversine_m(a: tuple[float,float], b: tuple[float,float]) -> float`; `geo.position_along(route: list[list[float]], fraction: float) -> tuple[float, float]` (fraction clamped to [0,1], distance-weighted, single-point route returns that point).
- Produces: `teams.TEAM_DEFAULTS = {"color": None, "capabilities": [], "base": None, "status": "available", "position": None, "order": None, "demo": False}`; `teams.view(team: dict, now: datetime) -> dict` returning the team plus `position` (computed while `en_route`/`returning`), `progress` (0–1), `eta_at`, and `status` advanced to `on_site` when `now >= started_at + eta_s` (en_route) or to `available` with `position = base` (returning). Teams with neither `base` nor `position` get `position: None` (listed, not drawn).
- Produces route: `PATCH /ops/teams/{id}` body `{color?, capabilities?, base?}` (real moderator; demo moderator only for demo teams).
- Order document shape (used by Tasks 3–6): `{"target": {"kind": "sos"|"demo_person"|"area"|"point", "ref": str|None, "lng": float, "lat": float, "label": str}, "route": [[lng,lat],...], "distance_m": float, "eta_s": float, "started_at": datetime, "by": {"id": str, "name": str}, "leg": "out"|"back"}`.

- [ ] **Step 1: Write failing tests**

```python
def test_position_is_halfway_at_half_the_eta():
    team = en_route_team(route=[[90.0, 24.0], [90.0, 24.1]], eta_s=600, started=T0)
    v = view(team, T0 + timedelta(seconds=300))
    assert v["position"]["lat"] == pytest.approx(24.05, abs=1e-4)
    assert v["status"] == "en_route"

def test_arrival_turns_status_on_site_at_target(): ...
def test_returning_team_becomes_available_at_base(): ...
def test_position_handles_zero_eta_and_single_point_routes():
    # eta_s=0 → on_site at target; route=[[90,24]] → position (90,24); now < started_at → route start
def test_team_without_base_or_position_is_not_drawn(): ...
def test_patch_team_sets_capabilities_and_base(client): ...
def test_patch_rejects_unknown_capability_and_points_outside_bangladesh(client): ...
```

- [ ] **Step 2: Run** `pytest tests/test_ops_teams.py -q` — Expected: FAIL.
- [ ] **Step 3: Implement** `geo.py`, `teams.py`, repository read/update of the extra fields (missing fields → `TEAM_DEFAULTS`, no migration needed), PATCH route. Capabilities literal: `"boat" | "medical" | "food_water" | "evacuation"`; points must be inside `[87.4,20.3]–[93.3,26.9]`.
- [ ] **Step 4: Run** `pytest -q` — Expected: all pass.
- [ ] **Step 5: Docs + commit** `"Ops: team state with computed positions"`.

### Task 3: Deterministic demo world

**Files:**
- Create: `Backend/app/modules/operations/demo_world.py`
- Modify: `app/core/config.py` (`DEMO_WORLD_ENABLED: bool = True`), `operations/repository.py` (`ops_settings` doc `{"_id": "demo_world", "enabled": bool}`), `router.py`
- Test: `Backend/tests/test_ops_demo_world.py`

**Interfaces:**
- Produces: `demo_world.OPERATING_AREAS` (same six areas, ids and centres as `Frontend/src/lib/rescueSim.ts:22-29`); `demo_world.people(day: date) -> list[dict]` (≈40 per area; fields `id` `"demo:{area}:{i}"`, `lng`, `lat`, `people`, `needs` (SOS `Need` values), `vulnerable`, `serious_injury`, `water_rising`, `waited_min`, `place`, `note`, `area_id`, `demo: True`); `demo_world.ensure_demo_teams() -> None` (creates 8 teams with `demo: True`, NGO-style names, colours, capabilities, base = an operating-area centre; idempotent by name); `demo_world.advance(teams: list[dict], people: list[dict], now: datetime) -> tuple[list[dict], set[str]]` returning updated demo teams (orders/status) and the ids of demo people already served; `demo_world.enabled() -> bool` (setting AND db toggle).
- Produces routes: `PUT /ops/demo-world {enabled: bool}` (real moderator only).
- Lifecycle algorithm (lazy, deterministic): for each demo team without a moderator order, replay cycles from 06:00 Asia/Dhaka of `day`: target = highest-priority unserved demo person in its area by (priority, distance); travel time = haversine × 1.3 at 15 km/h; on site 12 min; return to base; 5 min rest; repeat until `now`. A moderator order on a demo team replaces the current cycle until that order finishes, then cycles resume from that moment. People reached are "served". Same inputs → same output.

- [ ] **Step 1: Write failing tests**

```python
def test_same_day_gives_the_same_people_and_another_day_differs(): ...
def test_demo_people_ids_are_prefixed_and_stay_in_bangladesh(): ...
def test_ensure_demo_teams_is_idempotent(client): ...  # twice → 8 teams
def test_advance_is_deterministic_and_serves_people_over_time():
    # advance(..., 10:00) twice → equal; served at 14:00 ⊇ served at 10:00
def test_moderator_order_on_demo_team_overrides_cycle_until_done(): ...
def test_demo_world_toggle_needs_a_real_moderator(client): ...  # demo admin → 403
def test_disabled_demo_world_returns_no_demo_people_or_teams(): ...
```

- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement** with `random.Random(f"{area}|{day}")` seeding (Python port of the generation rules in `rescueSim.ts:140-200`; values need not match the TS bit-for-bit).
- [ ] **Step 4: Run** `pytest -q` — Expected: all pass.
- [ ] **Step 5: Docs + commit** `"Ops: deterministic demo world"`.

### Task 4: Orders, recall and team status kept in sync with SOS

**Files:**
- Create: `Backend/app/modules/operations/orders.py`
- Modify: `Backend/app/modules/rescue/service.py` (team-based helpers), `operations/router.py`, `schemas.py`
- Test: `Backend/tests/test_ops_orders.py`

**Interfaces:**
- Consumes: `teams.view`, `geo.position_along`, `demo_world.people`, `rescue.service`.
- Produces in `rescue/service.py`: `accept_for_team(request_id: str, team: dict, actor: dict) -> dict`, `progress_for_team(request_id, team, actor, status, message=None, outcome=None) -> dict`, `release_for_team(request_id, team, actor, reason, note) -> dict` — same rules and history steps as `accept`/`progress`/`release`, but the team is passed in instead of read from the viewer. Existing functions call these.
- Produces: `orders.send(team_id: str, target: dict, route: list | None, distance_m: float | None, eta_s: float | None, actor: dict) -> dict`; `orders.recall(team_id, actor) -> dict`; `orders.set_status(actor: dict, status: Literal["on_site","returning","available","done"], location: dict | None, outcome: dict | None) -> dict`.
- Routes: `POST /ops/teams/{id}/order`, `POST /ops/teams/{id}/recall` (moderator; demo moderator demo teams only), `POST /ops/teams/me/status` (member).
- Rules: route missing → straight line from current position (or base) to target, `distance_m` = haversine ×1.3, `eta_s` at 15 km/h, `estimated: true`. Route ≤ 2,000 points, all inside Bangladesh. Real team → real SOS: `accept_for_team` then `progress_for_team(en_route)`; if the SOS is taken → 409 `{owner: team name}` and the team is unchanged. Demo team → `kind: "sos"` → 409. Team `on_site` → linked SOS `arrived`; `done` → SOS `completed` with outcome (required for SOS targets) and team `returning`; recall before arrival → `release_for_team(..., "unable_to_reach", "recalled by moderator")`. Order of writes: SOS first, then team; if the team update fails, undo the SOS change with the reverse helper and return 500.

- [ ] **Step 1: Write failing tests**

```python
def test_sending_a_real_team_to_an_sos_accepts_it_and_sets_en_route(client): ...
def test_order_to_sos_taken_by_another_team_conflicts_and_changes_nothing(client):
    # 409, body names the owner; team order still None; SOS team unchanged
def test_demo_team_to_real_sos_is_refused(client): ...
def test_demo_moderator_cannot_order_real_teams(client): ...
def test_on_site_moves_the_sos_to_arrived_and_done_completes_it(client): ...
def test_recall_before_arrival_puts_the_sos_back_on_the_board(client): ...
def test_order_without_route_uses_an_estimated_straight_line(client): ...
def test_route_outside_bangladesh_or_too_long_is_rejected(client): ...
def test_existing_board_accept_progress_release_still_work(client):  # regression of the refactor
```

- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement** the helpers and `orders.py`; existing `/sos` routes keep their behaviour (`pytest tests/test_api_rescue_board.py` stays green).
- [ ] **Step 4: Run** `pytest -q` — Expected: all pass.
- [ ] **Step 5: Docs + commit** `"Ops: orders, recall and status synced with SOS"`.

### Task 5: Coverage and AI-assisted suggestions

**Files:**
- Create: `Backend/app/modules/operations/coverage.py`
- Modify: `operations/geo.py` (area lookup)
- Test: `Backend/tests/test_ops_coverage.py`

**Interfaces:**
- Consumes: `geospatial.service.place_name(GeoJSONPoint)` for upazila pcode/name/district.
- Produces: `geo.area_of(lng, lat) -> {"pcode": str, "name": str, "district_pcode": str} | None` (lru-cached by rounded point).
- Produces: `coverage.priority(person: dict) -> Literal["critical","urgent","standard"]` (same rules as `rescueSim.triage`: serious injury or pregnant-with-medical or house_danger+water_rising → critical; any vulnerable, water rising or waited > 180 min → urgent; else standard).
- Produces: `coverage.areas(people: list[dict], teams: list[dict], risk_by_district: dict[str, float]) -> list[dict]` — each `{pcode, name, district_pcode, need, help, state: "red"|"amber"|"green"|"over"|"none", waiting, by_need: {need: count}, teams_on_site: [ids], teams_coming: [ids], demo: bool}`; computed **separately** for demo (demo people × demo teams) and real (real people × real teams).
- Scores: `need = Σ weight(priority) × (1.5 if vulnerable else 1) × (1 + risk)` where `risk` is the district's predicted probability (0 if none); `help = Σ 1.0 per on-site team + 0.6 × max(0.3, 1 − eta_min/120) per en-route team` counting only teams whose capabilities cover at least one waiting need (a team with no capabilities counts as covering everything). Help in need-units: one team = 10 need-units. State: `none` if need = 0; `red` if help_units < 0.25 × need; `amber` if < need; `over` if help_units ≥ 2 × need and ≥ 2 teams; else `green`.
- Produces: `coverage.suggest(areas: list[dict], teams: list[dict], now: datetime) -> list[dict]` (max 3) — `{area_pcode, team_id, distance_m, eta_min, reason_en, reason_bn, demo}`; candidates = available teams + on-site teams in `over` areas; rank by eta (haversine ×1.3, 15 km/h) then capability match; never pair demo with real. (Deviation from the spec's "OSRM table": the backend has no OSRM client and Render's free plan makes outbound calls slow; the moderator sees the real road distance/ETA on the Send card before confirming.)

- [ ] **Step 1: Write failing tests**

```python
def test_need_weights_and_vulnerability_bonus():
    # 1 critical + 1 urgent-with-children → 5 + 3*1.5 = 9.5 (risk 0)
def test_area_with_waiting_people_and_no_team_is_red(): ...
def test_three_teams_on_a_small_need_is_over_served(): ...
def test_en_route_help_counts_less_than_on_site(): ...
def test_demo_teams_never_cover_real_people():
    # real person + demo team on site in same upazila → real area red
def test_suggestions_pick_the_nearest_capable_available_team_max_three(): ...
def test_suggestion_reason_mentions_waiting_count_and_distance(): ...
```

- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4:** `pytest -q` — PASS.
- [ ] **Step 5: Commit** `"Ops: coverage states and AI-assisted suggestions"`.

### Task 6: Shared snapshot `/ops/state`, public `/ops/public`, versions

**Files:**
- Create: `Backend/app/modules/operations/snapshot.py`
- Modify: `operations/router.py`, `schemas.py`, `geo.py` (centroids), `rescue/service.py` + `schemas.py` (`version` on board), `rescue/repository.py` (latest `updated_at`)
- Test: `Backend/tests/test_ops_snapshot.py`

**Interfaces:**
- Consumes: Tasks 2–5, `prediction.service.stored_predictions(today)` for `risk_by_district`.
- Produces: `geo.approximate_point(district_pcode: str | None, upazila_text: str | None) -> tuple[float, float, Literal["upazila","district"]] | None` (upazila name match within the district, case/space-insensitive, else district centroid).
- Produces: `snapshot.version() -> str` = ISO max `updated_at` over `sos_requests`, `rescue_teams`, `ops_chat`, `ops_settings`, plus the demo-world minute bucket (`now` floored to 30 s) when demo is on.
- `GET /ops/state?since=<version>` (member or moderator) → `304` when unchanged, else `{version, viewer: {kind, team_id}, teams: [team view], people: [person], areas: [...], suggestions: [...], demo_world: bool, counts: {teams_active, under_served, open_requests}}`. Person: `{id, kind: "sos"|"demo", lng, lat, approximate: bool, priority, status, needs, people, vulnerable, area_pcode, team_id, demo}` plus, only for viewers with rights, `{name, phone, place, note, reference}`. Rights: moderator → all real; member → real requests per existing board rules (`for_viewer`); demo moderator → real people without personal fields; demo people's personal fields are fake and always visible.
- `GET /sos` response gains `version` (same function).
- `GET /ops/public` (no login) → `{version, teams: [{id, name, color, status, position, demo}], areas: [{pcode, name, state, waiting, by_need}], counts}` — no people list at all.

- [ ] **Step 1: Write failing tests**

```python
def test_state_contains_real_sos_and_demo_people_with_versions(client): ...
def test_state_returns_304_when_nothing_changed(client): ...
def test_a_new_sos_changes_the_version_and_appears(client): ...
def test_public_view_has_no_personal_fields(client):
    # recursively scan JSON: no keys name/phone/place/note/reference/email; no "people" list
def test_pending_or_anonymous_cannot_read_state(client): ...  # 401/403
def test_demo_moderator_sees_real_people_without_personal_details(client): ...
def test_sos_without_gps_is_placed_at_its_upazila_centroid(client): ...
def test_sos_without_gps_and_unknown_upazila_uses_district_centroid(client): ...
def test_board_and_state_report_the_same_version(client): ...
def test_order_on_command_centre_shows_on_board_and_state(client):  # sync path
```

- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4:** `pytest -q` — PASS.
- [ ] **Step 5: Docs + commit** `"Ops: shared state, public view, change versions"`.

### Task 7: Chat

**Files:**
- Create: `Backend/app/modules/operations/chat.py`
- Modify: `operations/repository.py`, `router.py`, `schemas.py`, `app/core/database.py` (index `ops_chat` on `(channel, at)`)
- Test: `Backend/tests/test_ops_chat.py`

**Interfaces:**
- Produces: `GET /ops/chat?channel=<c>&after=<iso>` → `{messages: [{id, channel, text, at, sender: {name, team_name|None, role_label}, auto: bool}]}` (oldest first, max 200); `POST /ops/chat {channel, text}` → message.
- Channels: `all`, `team:{id}`, `demo`, `public`. Rights: real moderator → any (`public` creates an announcement through the existing announcements service and also echoes into `all`); member → `all` and own `team:{id}`; demo moderator → `demo` only (and reads `demo`); demo channel also shows synthesized `auto: true` messages from demo team transitions in the last 2 hours (from `demo_world.advance`, not stored).
- Text 1–1,000 chars after trim.

- [ ] **Step 1: Write failing tests**

```python
def test_member_posts_to_all_and_own_team_but_not_other_teams(client): ...
def test_moderator_posts_anywhere_and_public_creates_an_announcement(client): ...
def test_demo_moderator_is_limited_to_the_demo_channel(client): ...
def test_demo_channel_includes_automatic_demo_team_messages(client): ...
def test_after_returns_only_newer_messages_and_text_is_limited(client): ...
def test_a_chat_message_changes_the_state_version(client): ...
```

- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4:** `pytest -q` — PASS.
- [ ] **Step 5: Docs + commit** `"Ops: team chat"`.

### Task 8: Demo moderator refused on real admin and SOS routes

**Files:**
- Modify: `Backend/app/modules/accounts/router.py` (add `real_admins = require_real_admin()`), `Backend/app/modules/admin/router.py` (all non-GET routes), `Backend/app/modules/rescue/router.py` (`close`, `/admin/teams` POST, `/admin/users/{id}/team`), accounts `PATCH /admin/users/{id}/role`
- Test: `Backend/tests/test_ops_demo_limits.py`

**Interfaces:**
- Produces: `accounts.router.require_real_admin()` dependency: admin role and `not access.is_demo(user)`; refusal 403 `"Demo moderators can only direct demo teams."` and an audit record.

- [ ] **Step 1: Write failing test** `test_demo_moderator_is_refused_on_real_admin_routes` — parametrize over: create team, assign team, change role, change user status, create/withdraw announcement, close SOS, approve account → each 403 for the demo admin and still 2xx for a real admin.
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement** (swap `admins` for `real_admins` on those routes; GET routes unchanged). **Step 4:** `pytest -q` — PASS.
- [ ] **Step 5: Docs + commit** `"Demo moderator cannot touch real data"`.

---

## Frontend

### Task 9: Ops API client and smooth-movement helpers

**Files:**
- Create: `Frontend/src/services/operations.ts`, `Frontend/src/lib/opsGeo.ts`
- Test: `Frontend/tests/unit/opsGeo.spec.ts`

**Interfaces:**
- Produces in `operations.ts` (use the existing authenticated `call` helper pattern from `services/rescue.ts`): types `OpsTeam`, `OpsPerson`, `OpsArea`, `OpsSuggestion`, `OpsState`, `PublicState`, `ChatMessage`, `ViewerKind`; functions `getOpsState(since?: string): Promise<OpsState | "unchanged">`, `getPublicState(since?)`, `sendTeam(teamId, target, route?: RoadRoute)`, `recallTeam(teamId)`, `setMyStatus(status, location?, outcome?)`, `patchTeam(teamId, changes)`, `listPending()`, `approveAccount(id, {teamId} | {newTeam})`, `rejectAccount(id)`, `setDemoWorld(enabled)`, `getChat(channel, after?)`, `postChat(channel, text)`. Field names mirror Task 6/7 JSON exactly.
- Produces in `opsGeo.ts`: `positionAlong(route: [number, number][], fraction: number): [number, number]` (same rules as backend `geo.position_along`); `teamPositionAt(team: OpsTeam, nowMs: number): [number, number] | null` (uses `order.started_at`, `eta_s`, `route` so badges glide between polls).

- [ ] **Step 1: Write failing unit tests** — `positionAlong` halfway/clamp/single point; `teamPositionAt` returns base when available, interpolates when en route, `null` without base/position.
- [ ] **Step 2: Run** `npm run test:unit -- opsGeo` — FAIL.
- [ ] **Step 3: Implement.** **Step 4: Run** — PASS; `npx tsc --noEmit` clean.
- [ ] **Step 5: Commit** `"Frontend: ops API client and movement helpers"`.

### Task 10: One shared store for every rescue tab

**Files:**
- Create: `Frontend/src/components/rescue/useOpsState.ts`
- Modify: `Frontend/src/components/rescue/RescueConsole.tsx` (wrap tabs in `<OpsStateProvider>`)
- Test: `Frontend/tests/unit/opsStore.spec.ts`

**Interfaces:**
- Produces: `OpsStateProvider({ mode: "member" | "moderator" | "public", children })`; `useOpsState(): { state: OpsState | PublicState | null; offline: boolean; lastUpdated: number | null; refresh(): Promise<void>; act<T>(write: () => Promise<T>, optimistic?: (s) => s): Promise<T> }`. Polls every 5,000 ms with `since=version`, pauses while `document.hidden`, `act` applies the optimistic change, runs the write, then `refresh()`; on write error it reverts and rethrows. Keep the store logic in a pure reducer `opsReducer(state, event)` exported for the unit test.

- [ ] **Step 1: Write failing tests** — `keeps last state and flags offline when fetch fails`; `unchanged response keeps the same object`; `optimistic change is reverted when the write fails`.
- [ ] **Step 2: Run** `npm run test:unit -- opsStore` — FAIL. **Step 3: Implement.** **Step 4:** PASS.
- [ ] **Step 5: Commit** `"Frontend: shared live store for rescue tabs"`.

### Task 11: Command map

**Files:**
- Create: `Frontend/src/components/rescue/CommandMap.tsx`

**Interfaces:**
- Consumes: `useOpsState`, `teamPositionAt`, `loadMask`, upazila shapes from `public/geo/upazilas/<district pcode>.json` (load only districts present in `areas`), `PRIORITY_STYLE` from `lib/rescueSim.ts`.
- Produces: `<CommandMap mode="moderator"|"member"|"public" selected={Selection|null} onSelect={(s: Selection) => void} onPickPoint?={(lngLat) => void} bn={boolean} />` with `type Selection = {kind: "team"|"person"|"area", id: string}`; imperative `flyTo(selection)` via `ref`.
- Behaviour (spec 6.2): coverage fill by `state` (red `#e5484d`, amber `#f5a524`, green `#2e9e6a`, over `#7c3aed`, none transparent), opacity 0.35 at zoom ≤ 8 down to 0.12 at zoom ≥ 12; team badges as HTML markers (initials + team colour, ring by status: en route `#1a73e8`, on site `#2e9e6a`, returning `#64748b`), moved every animation frame with `teamPositionAt`; remaining route dashed, animated; people as a clustered GeoJSON source (clusters at zoom < 11), critical pins pulse; "demo" tag on demo items; "approximate" style (hollow ring) for approximate people; fit-to-all button; Bangladesh bounds and mask. Public mode: no people layer.

- [ ] **Step 1:** Build the component; mount it temporarily in Command centre tab placeholder.
- [ ] **Step 2: Verify** — dev server on :3200, log in as demo Moderator, Playwright screenshot shows coloured areas, moving demo badges (two screenshots 5 s apart differ), clusters; zoom in/out smooth; no console errors.
- [ ] **Step 3: Commit** `"Frontend: command map"`.

### Task 12: Moderator Command centre (layout A)

**Files:**
- Create: `Frontend/src/components/rescue/CommandCentre.tsx`, `panels/{TeamsPanel,ChatPanel,SuggestionBar,StatsBar,SendTeamCard,ApproveDialog,MoreMenu,FacilitiesPanel}.tsx`
- Modify: `RescueConsole.tsx` (third tab "Command centre" / "কমান্ড সেন্টার", default for moderators)
- Move: places form from `AdminPanel.tsx` (`placesOnly` branch) into `FacilitiesPanel.tsx`
- Test: `Frontend/tests/e2e/command-centre.spec.ts`

**Interfaces:**
- Consumes: Tasks 9–11.
- Behaviour: follow spec 6.11 for what is visible by default (map, 3-number top bar, top suggestion with Send and "+2 more", selection card with one main button, chat button with unread count, pending badge) and what is collapsed (team list as a one-line summary, chat panel, other suggestions, settings ⋯ menu with demo toggle, public view link, More). Full-screen map; floating collapsible panels (collapse state in `localStorage` key `rk.cc.panels`, wrapped in try/catch); phones (< 768 px) → bottom sheet with tabs Teams / Chat / AI. **Send flow**: select team → click person/area/point → `SendTeamCard` shows road distance/ETA from `roadRoute` (fallback `estimateTravel`, "approximate" tag) → Send = `act(() => sendTeam(...))`; 409 → message with owner and "Send as support" (calls existing support join). **Recall** button on team card. **TeamsPanel**: grouped by status, real/demo filter, "Pending approval (n)" → `ApproveDialog` (choose team or create new). **SuggestionBar**: up to 3, Send/Skip (skip stored in `localStorage` `rk.cc.skip` for 10 min). **StatsBar**: counts, demo-world toggle (hidden for demo moderator), "Public view" link, "Reconnecting…" badge while `offline`. **Team settings** (real moderator; demo moderator for demo teams): colour, capabilities, and base set by clicking the map → `patchTeam`. **Empty state** when the demo world is off and there are no real teams or requests: a card explaining how volunteers sign up and get approved. **ChatPanel**: channel picker (All, each team, Public; demo moderator: Demo only), polls `getChat` every 5 s while open. **MoreMenu** (real moderator only): Facilities, Close a fake/duplicate SOS (existing close route with reason).

- [ ] **Step 1: Write e2e test** (runs against local backend + dev server): demo Moderator enters, sees Command centre, sends a demo team to a demo person, sees it in the team list as "en route"; chat message posted to Demo channel appears; MoreMenu and demo toggle are absent.
- [ ] **Step 2: Run** `npm run test:e2e -- command-centre` — FAIL. **Step 3: Implement.** **Step 4:** PASS; manual check at 390 px width.
- [ ] **Step 5: Commit** `"Frontend: moderator Command centre"`.

### Task 13: Team member view in sync (Mission map, board, my order)

**Files:**
- Create: `Frontend/src/components/rescue/MyTeamCard.tsx`
- Modify: `RescueMissions.tsx`, `MissionMap.tsx` (read people and own team from `useOpsState` instead of `makeCandidates`/`planMissions`), the Live SOS board component (read `useOpsState` + `listSos` together, refresh through `act`), `lib/rescueSim.ts` (keep only `PRIORITY_STYLE`, `NEED_TEXT`, `VULNERABLE_TEXT`, `triage` helpers still used; delete the rest)
- Test: extend `tests/e2e/command-centre.spec.ts`

**Interfaces:**
- Default view (spec 6.11): `MyTeamCard` + map with my route; board, chat and other teams one click away.
- `MyTeamCard`: shows current order (target, distance, ETA, who sent it), buttons "I'm here" (sends phone location once if permitted), "On site", "Done" (outcome dialog for SOS targets), "Returning"; team chat (own team + All) reuses `ChatPanel` with `mode="member"`.

- [ ] **Step 1: Write e2e test** — moderator (real admin seeded in local DB via `scripts/seed_local_test_accounts.py`) sends a real team to a real SOS; within 6 s the team member's board shows the SOS as "en route" for their team and Mission map shows the route; member presses "On site" → moderator map shows the team on site and the board shows "arrived".
- [ ] **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4:** PASS.
- [ ] **Step 5: Commit** `"Frontend: team view synced with Command centre"`.

### Task 14: Public live view, Moderator entry, remove the old admin panel

**Files:**
- Create: `Frontend/src/components/rescue/PublicLiveMap.tsx` (spec 6.11: map + 3 numbers + one-line legend; area details on tap)
- Modify: `CitizenPortalApp.tsx` (`/rescue` without login → `PublicLiveMap`; remove `AdminConsole` view), `site/SiteNavigation.tsx` (nav item "Live missions" / "চলমান উদ্ধার অভিযান"; remove "Admin Control Centre"; role label `admin` → "Moderator"), `QuickEntry.tsx` (card "Moderator" / "মডারেটর", text "Command centre: teams, needs and chat on one map", enters `/rescue`)
- Delete: `src/app/admin/`, `src/components/admin/`, `src/components/AdminPanel.tsx`, unused exports in `src/services/admin.ts`
- Test: extend e2e — anonymous `/rescue` shows the map with teams and area colours, network responses contain no `phone`/`name` keys for people; `/admin` returns 404.

- [ ] **Step 1: Write e2e test.** **Step 2: Run** — FAIL. **Step 3: Implement.** **Step 4:** PASS; `npx tsc --noEmit` and `npm run lint` clean (no imports of deleted files: `grep -rn "components/admin\|AdminPanel" src` → nothing).
- [ ] **Step 5: Commit** `"Frontend: public live view, Moderator entry, admin panel removed"`.

### Task 15: Docs, full verification and PR

**Files:**
- Modify: `Backend/readme.md` (Command centre section: roles, sync, demo world, AI-assisted scoring and its limits, new settings `DEMO_WORLD_ENABLED`), `Backend/docs/FRONTEND_API_GUIDE.md` (final check), `README.md` test count

- [ ] **Step 1:** `cd Backend && pytest -q` — Expected: all pass; note the count.
- [ ] **Step 2:** Stop the :3200 dev server (`fuser -k 3200/tcp`), `cd Frontend && npm run lint && npm run build && npm run test:unit` — Expected: success. Restart the dev server afterwards (`npx next dev -p 3200` in background).
- [ ] **Step 3:** Playwright walkthrough with screenshots: public view, demo Moderator (send, chat, suggestion Send), real moderator (approve a pending volunteer into a new team, More → Facilities), team member (order card, On site), phone width 390 px.
- [ ] **Step 4:** Secret scan of the diff (`git diff origin/production | grep -iE 'mongodb\+srv|token|password'` → only documentation lines); never stage `.env*` or `skills/`.
- [ ] **Step 5:** Commit docs, `git push origin younus`, open PR `younus` → `production` titled "Rescue Command Centre: moderator mode, shared live map, chat" with the test summary and the manual steps (none new on Render; `DEMO_WORLD_ENABLED` defaults on).
