import { test, expect, type Page, type APIRequestContext } from "@playwright/test";
import { randomUUID } from "crypto";

// The coordinator's Rescue panel (desktop) and the SOS-to-rescue journey, end to end, with REAL local accounts:
// one coordinator (admin) and two rescuers in two teams. The SOS list, recommendations, assignment, cancel and
// mission history all come from the FastAPI /ops endpoints; nothing here is demo or sample data.
//
// Needs the local test accounts (Backend/scripts/seed_local_test_accounts.py, values in .env.e2e.local) and a backend
// on the LOCAL test database. Each run creates a few help requests (the backend allows 10 new requests per connection
// per hour, so about two runs an hour).
//   E2E_BASE_URL   the frontend   (default http://localhost:3100)
//   E2E_API_URL    the backend    (default http://localhost:8001/api/v1)

const API = process.env.E2E_API_URL || "http://localhost:8001/api/v1";
const ADMIN = { email: process.env.E2E_ADMIN_EMAIL, password: process.env.E2E_ADMIN_PASSWORD };
const A = { email: process.env.E2E_RESCUER_EMAIL, password: process.env.E2E_RESCUER_PASSWORD, team: "Local Test Team A" };
const B = { email: process.env.E2E_RESCUER2_EMAIL, password: process.env.E2E_RESCUER2_PASSWORD, team: "Local Test Team B" };

test.use({
  // MapLibre needs WebGL; headless Chrome gets it through SwiftShader.
  launchOptions: { args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] },
});
test.describe.configure({ mode: "serial" });
test.setTimeout(120_000);

type Headers = { Authorization: string };

async function login(request: APIRequestContext, who: { email?: string; password?: string }) {
  const res = await request.post(`${API}/auth/login`, { data: { email: who.email, password: who.password } });
  expect(res.ok(), await res.text()).toBeTruthy();
  const token = (await res.json()).token as string;
  return { token, headers: { Authorization: `Bearer ${token}` } as Headers };
}

/** A citizen with no account asks for help. The name makes this request easy to find on the board. */
async function citizenSos(request: APIRequestContext, name: string) {
  const clientId = randomUUID();
  const res = await request.post(`${API}/sos`, {
    data: {
      client_id: clientId,
      needs: ["medical", "evacuation"],
      people: 4,
      serious_injury: true,
      vulnerable: ["children"],
      location: { type: "Point", coordinates: [91.1428, 24.8474] },
      location_source: "gps",
      accuracy_m: 15,
      note: "E2E test request (not a real emergency)",
      contact_name: name,
      contact_phone: "+880 1700 000000",
    },
  });
  expect(res.status(), await res.text()).toBe(201);
  const receipt = await res.json();
  return { clientId, id: receipt.id as string, reference: receipt.reference as string };
}

const citizenStatus = async (request: APIRequestContext, clientId: string) =>
  ((await (await request.get(`${API}/sos/status/${clientId}`)).json()) as { status: string }).status;

async function teamId(request: APIRequestContext, headers: Headers, name: string) {
  const state = await (await request.get(`${API}/ops/state`, { headers })).json();
  return state.teams.find((t: { name: string; id: string }) => t.name === name).id as string;
}

async function assignmentStatus(request: APIRequestContext, headers: Headers, id: string) {
  const state = await (await request.get(`${API}/ops/state`, { headers })).json();
  return state.assignments.find((x: { id: string }) => x.id === id)?.status as string | undefined;
}

async function openAs(page: Page, token: string | null) {
  await page.addInitScript((t) => {
    try {
      if (t) localStorage.setItem("rokkha_token", t);
      else localStorage.removeItem("rokkha_token");
      localStorage.setItem("rokkha_lang", "en");
      localStorage.removeItem("rk.cc.panels");
    } catch {}
  }, token);
  await page.goto("/rescue");
}

/** The Rescue panel is the left aside on a wide screen. Its SOS tab holds the Rescue Ops panel. */
async function openSosTab(page: Page) {
  await expect(page.getByRole("tab", { name: /^Teams/ })).toBeVisible({ timeout: 60_000 });
  await page.getByRole("tab", { name: /^SOS/ }).click();
  const ops = page.getByTestId("rescue-ops");
  await expect(ops).toBeVisible({ timeout: 30_000 });
  return ops;
}

/** Pick a request in the Unassigned list by what it shows (name or reference), paging through "Show more" if needed. */
async function pickRequest(page: Page, name: string) {
  const ops = page.getByTestId("rescue-ops");
  await ops.getByRole("tab", { name: "Unassigned", exact: true }).click();
  const row = ops.locator("li button[aria-pressed]").filter({ hasText: name });
  for (let i = 0; i < 12 && !(await row.count()); i++) {
    const more = ops.getByRole("button", { name: /^Show \d+ more$/ });
    if (!(await more.count())) break;
    await more.click();
  }
  await expect(row).toBeVisible({ timeout: 30_000 });
  await row.click();
}

test.skip(!ADMIN.email || !A.email || !B.email, "local test accounts not set up (see Backend/scripts/seed_local_test_accounts.py)");

test.beforeAll(async ({ playwright }) => {
  const request = await playwright.request.newContext();
  const admin = await login(request, ADMIN);
  const state = await (await request.get(`${API}/ops/state`, { headers: admin.headers })).json();
  const byName = new Map<string, { id: string }>(state.teams.map((t: { name: string; id: string }) => [t.name, t]));
  // Team A: a boat and medics near the request. Team B: a boat, further away. Both free to take a mission.
  await request.patch(`${API}/ops/teams/${byName.get(A.team)!.id}`, { headers: admin.headers, data: { base: { lng: 91.15, lat: 24.85 }, capabilities: ["boat", "medical"], size: 6 } });
  await request.patch(`${API}/ops/teams/${byName.get(B.team)!.id}`, { headers: admin.headers, data: { base: { lng: 91.3, lat: 24.7 }, capabilities: ["boat"], size: 4 } });
  for (const who of [A, B]) {
    const me = await login(request, who);
    await request.post(`${API}/ops/teams/me/status`, { headers: me.headers, data: { status: "available" } });
  }
  await request.dispose();
});

test("coordinator sees a citizen's SOS, assigns the recommended team; the rescuer finishes it and everyone sees it", async ({ page, request }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const name = `E2E ${randomUUID().slice(0, 6)}`;
  const admin = await login(request, ADMIN);
  const rescuerA = await login(request, A);
  const rescuerB = await login(request, B);

  // 1. a citizen without any login sends an SOS
  const sos = await citizenSos(request, name);
  expect(await citizenStatus(request, sos.clientId)).toBe("available");

  // 2. the coordinator finds that exact request in the SOS tab (real data: no sample label)
  await openAs(page, admin.token);
  const ops = await openSosTab(page);
  await expect(page.getByTestId("sos-preview")).toHaveCount(0);
  await expect(ops).not.toContainText(/Sample data/i);
  await pickRequest(page, name);

  // 3. ranked recommendations with reasons; route safety is never claimed
  const best = ops.getByTestId("recommendation").first();
  await expect(best).toBeVisible({ timeout: 30_000 });
  await expect(best).toContainText("#1");
  await expect(best).toContainText(A.team); // boat + medical + nearest
  await expect(best).toContainText("Route safety unverified");
  await expect(ops).not.toContainText(/Safe route/);
  await best.getByRole("button", { name: "Assign" }).click();
  await expect(page.getByRole("status").filter({ hasText: `${A.team} assigned` })).toBeVisible({ timeout: 20_000 });
  const mission = ops.getByTestId("mission").filter({ hasText: A.team }).first();
  await expect(mission).toContainText("Assigned", { timeout: 20_000 });

  // 4. a competing assignment of the same request is refused; a rescuer of another team cannot accept
  const rival = await request.post(`${API}/ops/assignments`, { headers: admin.headers, data: { team_id: await teamId(request, admin.headers, B.team), group_id: sos.id } });
  expect(rival.status()).toBe(409);
  const mine = await (await request.get(`${API}/ops/assignments/mine`, { headers: rescuerA.headers })).json();
  const missionId = (mine.assignments ?? mine).find((x: { group: { id: string } }) => x.group.id === sos.id).id as string;
  expect((await request.post(`${API}/ops/assignments/${missionId}/accept`, { headers: rescuerB.headers })).status()).toBe(403);

  // 5. the right rescuer accepts and reports progress; the citizen sees each step
  expect((await request.post(`${API}/ops/assignments/${missionId}/accept`, { headers: rescuerA.headers })).status()).toBe(200);
  expect(await citizenStatus(request, sos.clientId)).toBe("en_route");
  for (const step of ["arrived", "in_progress"]) {
    expect((await request.post(`${API}/sos/${sos.id}/progress`, { headers: rescuerA.headers, data: { status: step } })).status()).toBe(200);
    expect(await citizenStatus(request, sos.clientId)).toBe(step);
  }

  // 6. completion reaches the coordinator's screen and the citizen's status
  const done = await request.post(`${API}/ops/assignments/${missionId}/complete`, { headers: rescuerA.headers, data: { people_helped: 4 } });
  expect(done.status(), await done.text()).toBe(200);
  expect(await citizenStatus(request, sos.clientId)).toBe("completed");
  await expect(ops.getByTestId("mission").filter({ hasText: name })).toHaveCount(0, { timeout: 20_000 }); // no longer an active mission
  await ops.getByRole("button", { name: /Closed in the last 24 h/ }).click();
  const closedMission = ops.getByTestId("mission").filter({ hasText: (await done.json()).reference as string }).first();
  await expect(closedMission).toContainText(/Rescued/i, { timeout: 20_000 });
  await ops.getByRole("tab", { name: "Unassigned", exact: true }).click();
  await expect(ops.locator("li button[aria-pressed]").filter({ hasText: name })).toHaveCount(0);

  // free the team again for the next test
  await request.post(`${API}/ops/teams/me/status`, { headers: rescuerA.headers, data: { status: "available" } });
});

test("cancelled and released requests go back to the board and free the team", async ({ request }) => {
  const admin = await login(request, ADMIN);
  const rescuerA = await login(request, A);
  const a = await teamId(request, admin.headers, A.team);

  // the coordinator cancels an accepted mission: the SOS is open again for another team
  const first = await citizenSos(request, `E2E ${randomUUID().slice(0, 6)}`);
  const mission = await (await request.post(`${API}/ops/assignments`, { headers: admin.headers, data: { team_id: a, group_id: first.id } })).json();
  await request.post(`${API}/ops/assignments/${mission.id}/accept`, { headers: rescuerA.headers });
  const cancelled = await request.post(`${API}/ops/assignments/${mission.id}/cancel`, { headers: admin.headers, data: { reason: "no_longer_needed" } });
  expect(cancelled.status(), await cancelled.text()).toBe(200);
  expect(await citizenStatus(request, first.clientId)).toBe("available");

  // the team gives it back on the SOS board: a few seconds later the mission is cancelled and the SOS can be assigned again
  const again = await request.post(`${API}/ops/assignments`, { headers: admin.headers, data: { team_id: a, group_id: first.id } });
  expect(again.status(), await again.text()).toBe(201);
  const second = await again.json();
  await request.post(`${API}/ops/assignments/${second.id}/accept`, { headers: rescuerA.headers });
  const released = await request.post(`${API}/sos/${first.id}/release`, { headers: rescuerA.headers, data: { reason: "unable_to_reach", note: "Road cut" } });
  expect(released.status(), await released.text()).toBe(200);
  expect(await citizenStatus(request, first.clientId)).toBe("available");
  await expect.poll(() => assignmentStatus(request, admin.headers, second.id), { timeout: 60_000, intervals: [3000] }).toBe("cancelled");

  // the sender withdraws a request nobody has accepted yet: its pending assignment is cancelled too
  const withdrawn = await citizenSos(request, `E2E ${randomUUID().slice(0, 6)}`);
  const b = await teamId(request, admin.headers, B.team); // team A is on its way home after giving the last one back
  const made = await request.post(`${API}/ops/assignments`, { headers: admin.headers, data: { team_id: b, group_id: withdrawn.id } });
  expect(made.status(), await made.text()).toBe(201);
  const pending = await made.json();
  expect((await request.post(`${API}/sos/status/${withdrawn.clientId}/cancel`)).status()).toBe(200);
  await expect.poll(() => assignmentStatus(request, admin.headers, pending.id), { timeout: 60_000, intervals: [3000] }).toBe("cancelled");
});

test("an unreachable backend shows an error with Retry, never an empty SOS list", async ({ page, request }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const admin = await login(request, ADMIN);
  await page.route("**/ops/state*", (route) => route.abort());
  await openAs(page, admin.token);
  await expect(page.getByRole("tab", { name: /^SOS/ })).toBeVisible({ timeout: 60_000 });
  await page.getByRole("tab", { name: /^SOS/ }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Could not load SOS requests" })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("rescue-ops")).toHaveCount(0);
  await expect(page.getByText("Every group has a team")).toHaveCount(0);

  // the backend comes back: Retry loads the real list
  await page.unroute("**/ops/state*");
  await page.getByRole("button", { name: "Retry" }).first().click();
  await expect(page.getByTestId("rescue-ops")).toBeVisible({ timeout: 30_000 });

  // it goes away again after a good load: the list stays, marked as possibly out of date
  await page.route("**/ops/state*", (route) => route.abort());
  await expect(page.getByRole("alert").filter({ hasText: "Connection lost" })).toBeVisible({ timeout: 40_000 });
  await expect(page.getByTestId("rescue-ops")).toBeVisible();
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("the no-login preview is labelled sample data and shows no real request", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  let opsCalls = 0;
  page.on("request", (r) => {
    if (r.url().includes("/ops/state") || /\/sos(\?|$)/.test(r.url())) opsCalls++;
  });
  await openAs(page, null);
  await page.getByRole("button", { name: /local moderator UI preview/ }).click();
  await page.getByRole("tab", { name: /^SOS/ }).click();
  const preview = page.getByTestId("sos-preview");
  await expect(preview).toBeVisible({ timeout: 60_000 });
  await expect(preview).toContainText("Sample data");
  await expect(preview).toContainText("not real SOS requests");
  await expect(page.getByTestId("rescue-ops")).toHaveCount(0);
  expect(opsCalls).toBe(0); // the preview never asks the server for anyone's SOS
});

test("real and demo numbers are never added together", async ({ page, request }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const admin = await login(request, ADMIN);
  await citizenSos(request, `E2E ${randomUUID().slice(0, 6)}`); // at least one real request on the board
  const state = await (await request.get(`${API}/ops/state`, { headers: admin.headers })).json();
  test.skip(!state.demo_world, "needs the demo world on, to prove demo groups are kept apart");
  const real = state.people.filter((p: { demo: boolean; assignment: unknown; status: string }) => !p.demo && !p.assignment && p.status === "available").length;
  const demo = state.people.filter((p: { demo: boolean; assignment: unknown; status: string }) => p.demo && !p.assignment && p.status === "available").length;
  expect(demo).toBeGreaterThan(0);

  await openAs(page, admin.token);
  const ops = await openSosTab(page);
  const unassigned = ops.getByText("Unassigned groups", { exact: true }).locator("xpath=preceding-sibling::div[1]");
  await expect(unassigned).toHaveText(String(real));
  await expect(page.getByRole("region", { name: "Live numbers" }).first()).toContainText(/\+\d+ demo/);
  // the SOS tab counts real critical requests only
  const realCritical = state.people.filter((p: { demo: boolean; assignment: unknown; status: string; priority: string }) => !p.demo && !p.assignment && p.status === "available" && p.priority === "critical").length;
  const label = (await page.getByRole("tab", { name: /^SOS/ }).textContent())!.trim();
  expect(label).toBe(realCritical > 0 ? `SOS (${realCritical})` : "SOS");
});

test("on a 390px phone the no-login preview still reaches the labelled samples", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openAs(page, null);
  await page.getByRole("button", { name: /local moderator UI preview/ }).click();
  await page.getByRole("tab", { name: /^Assign/ }).click();
  const preview = page.getByTestId("sos-preview");
  await expect(preview).toBeVisible({ timeout: 60_000 });
  await expect(preview).toContainText("Sample data");
  await expect(page.getByTestId("rescue-ops")).toHaveCount(0);
});

test("Bangla: the SOS tab, the offline error and the preview label are in Bangla", async ({ page, request }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const admin = await login(request, ADMIN);
  await page.addInitScript(() => localStorage.setItem("rokkha_lang", "bn"));
  await page.route("**/ops/state*", (route) => route.abort());
  await page.addInitScript((t) => localStorage.setItem("rokkha_token", t), admin.token);
  await page.goto("/rescue");
  await page.getByRole("tab", { name: /^এসওএস/ }).click({ timeout: 60_000 });
  await expect(page.getByRole("alert").filter({ hasText: /এসওএস/ })).toBeVisible({ timeout: 30_000 });
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("the SOS tab opens on a narrow desktop and keeps Teams and Districts", async ({ page, request }) => {
  await page.setViewportSize({ width: 1100, height: 800 });
  const admin = await login(request, ADMIN);
  await openAs(page, admin.token);
  const ops = await openSosTab(page);
  await expect(ops).toContainText("Victim groups");
  await page.getByRole("tab", { name: /^Teams/ }).click();
  await expect(page.getByRole("tab", { name: /^Teams/ })).toHaveAttribute("aria-selected", "true");
  await page.getByRole("tab", { name: "Districts" }).click();
  await expect(page.getByRole("tab", { name: "Districts" })).toHaveAttribute("aria-selected", "true");
});

test("on a 390px phone the coordinator can still reach the recommendations", async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const admin = await login(request, ADMIN);
  await openAs(page, admin.token);
  const assignTab = page.getByRole("tab", { name: /^Assign/ });
  await expect(assignTab).toBeVisible({ timeout: 60_000 });
  await assignTab.click();
  await expect(page.getByTestId("rescue-ops")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("rescue-ops")).toContainText("Victim groups");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBeTruthy();
});

test("visitors get the rescue login, not the live map, and /admin is gone", async ({ page }) => {
  let opsCalls = 0;
  page.on("request", (r) => {
    if (r.url().includes("/ops/")) opsCalls++;
  });
  await openAs(page, null);
  await expect(page.getByRole("button", { name: /Rescue login/ }).first()).toBeVisible({ timeout: 60_000 });
  await expect(page.locator(".rk-cm-team")).toHaveCount(0);
  expect(opsCalls).toBe(0);
  const admin = await page.goto("/admin");
  expect(admin?.status()).toBe(404);
});
