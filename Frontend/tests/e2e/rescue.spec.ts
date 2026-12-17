import { test, expect, type Browser, type Page, type APIRequestContext } from "@playwright/test";
import { showEmailLogin } from "./helpers";
import { randomUUID } from "crypto";

// Real rescue work, end to end, with two real rescuer accounts in two different teams.
// Teams work from the Mission map (orders come from a moderator); accepting and moving a help
// request on is the shared /sos API the moderator's panel and the teams both use.
// Needs the LOCAL test accounts (Backend/scripts/seed_local_test_accounts.py, values in .env.e2e.local)
// and a backend on the LOCAL test database. Each run creates two help requests (the backend allows
// 10 new requests per connection per hour, so about five runs an hour). Every request is closed at the end.

const API = process.env.E2E_API_URL || "http://localhost:8001/api/v1";
const A = { email: process.env.E2E_RESCUER_EMAIL, password: process.env.E2E_RESCUER_PASSWORD, team: "Local Test Team A" };
const B = { email: process.env.E2E_RESCUER2_EMAIL, password: process.env.E2E_RESCUER2_PASSWORD, team: "Local Test Team B" };
const ADMIN = { email: process.env.E2E_ADMIN_EMAIL, password: process.env.E2E_ADMIN_PASSWORD };

test.skip(!A.email || !B.email || !ADMIN.email, "local test accounts not set up (see Backend/scripts/seed_local_test_accounts.py)");
test.describe.configure({ mode: "serial" });

async function sendRequest(request: APIRequestContext, note: string) {
  const clientId = randomUUID(); // the sender's own key; the server stores it unreadable and never returns it
  const res = await request.post(`${API}/sos`, {
    data: {
      client_id: clientId,
      needs: ["evacuation"],
      people: 3,
      location: { type: "Point", coordinates: [91.1428, 24.8474] },
      location_source: "gps",
      accuracy_m: 15,
      note,
      contact_name: "E2E test (not a real person)",
      contact_phone: "+880 1700 000000",
    },
  });
  expect(res.status(), await res.text()).toBe(201);
  return { ...((await res.json()) as { id: string; reference: string }), client_id: clientId };
}

async function token(request: APIRequestContext, who: { email?: string; password?: string }) {
  const res = await request.post(`${API}/auth/login`, { data: { email: who.email, password: who.password } });
  expect(res.ok()).toBeTruthy();
  return (await res.json()).token as string;
}

const auth = (t: string) => ({ headers: { Authorization: `Bearer ${t}` } });

async function close(request: APIRequestContext, admin: string, id: string) {
  await request.post(`${API}/sos/${id}/close`, { ...auth(admin), data: { reason: "other", note: "E2E test request" } });
}

// Leftovers from an interrupted run would block a team (one active request per team): close them first.
test.beforeAll(async ({ request }) => {
  const admin = await token(request, ADMIN);
  const board = await (await request.get(`${API}/sos`, auth(admin))).json();
  for (const r of board.requests ?? [])
    if (String(r.note ?? "").startsWith("E2E:") && !["completed", "closed", "cancelled"].includes(r.status)) await close(request, admin, r.id);
});

async function rescuerPage(browser: Browser, who: { email?: string; password?: string; team: string }): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await ctx.newPage();
  await page.addInitScript(() => {
    try {
      localStorage.setItem("rokkha_lang", "en");
    } catch {}
  });
  await page.goto("/login");
  await showEmailLogin(page);
  await page.getByLabel("Email").fill(who.email!);
  await page.getByLabel("Password", { exact: true }).fill(who.password!);
  await page.getByRole("button", { name: "Log in", exact: true }).last().click();
  await expect(page).toHaveURL(/\/rescue$/);
  // The Mission map with this team's own card; a real account gets no demo note.
  const mine = page.getByRole("region", { name: "My team" });
  await expect(mine).toBeVisible({ timeout: 45_000 });
  await expect(mine.getByRole("heading", { name: who.team })).toBeVisible();
  await expect(page.getByTestId("demo-rescuer-note")).toHaveCount(0);
  return page;
}

test("two teams accept at once: exactly one gets it, then the full lifecycle, one step at a time", async ({ browser, request }) => {
  const sent = await sendRequest(request, "E2E: two teams accept at once");
  const admin = await token(request, ADMIN);
  try {
    const [a, b] = await Promise.all([rescuerPage(browser, A), rescuerPage(browser, B)]);
    const [ta, tb] = await Promise.all([token(request, A), token(request, B)]);

    const seenBy = async (t: string) => (await (await request.get(`${API}/sos`, auth(t))).json()).requests.find((r: any) => r.id === sent.id);
    // Both real teams see the request; contact details stay hidden until a team is responsible for it.
    for (const t of [ta, tb]) {
      const seen = await seenBy(t);
      expect(seen.status).toBe("available");
      expect(seen.contact_phone).toBeNull();
      expect(seen.contact_hidden).toBe(true);
    }

    const [ra, rb] = await Promise.all([
      request.post(`${API}/sos/${sent.id}/accept`, auth(ta)),
      request.post(`${API}/sos/${sent.id}/accept`, auth(tb)),
    ]);
    // The backend decides: one 200, one 409, one primary team, recorded once.
    expect([ra.status(), rb.status()].sort()).toEqual([200, 409]);
    const board = await (await request.get(`${API}/sos`, auth(admin))).json();
    const stored = board.requests.find((r: any) => r.id === sent.id);
    expect(stored.status).toBe("accepted");
    expect([A.team, B.team]).toContain(stored.team.name);
    expect(stored.history.filter((s: any) => s.event === "accepted")).toHaveLength(1);

    const [winner, loser] = stored.team.name === A.team ? [ta, tb] : [tb, ta];
    // Only the responsible team now sees the sender's phone number.
    expect((await seenBy(winner)).contact_phone).toBeTruthy();
    expect((await seenBy(loser)).contact_phone).toBeNull();
    // Only the winning team can move it on.
    expect((await request.post(`${API}/sos/${sent.id}/progress`, { ...auth(loser), data: { status: "en_route" } })).ok()).toBeFalsy();

    // Accepting did NOT mark the team en route: that is a separate, explicit step.
    for (const status of ["en_route", "arrived", "in_progress", "completed"]) {
      const step = await request.post(`${API}/sos/${sent.id}/progress`, { ...auth(winner), data: status === "completed" ? { status, outcome: { people_helped: 3 } } : { status } });
      expect(step.status(), await step.text()).toBe(200);
      expect((await step.json()).status).toBe(status);
    }

    const done = await (await request.get(`${API}/sos?status=completed`, auth(admin))).json();
    const final = done.requests.find((r: any) => r.id === sent.id);
    expect(final.status).toBe("completed");
    expect(final.history.map((s: any) => s.event)).toEqual(expect.arrayContaining(["accepted", "en_route", "arrived", "in_progress", "completed"]));
    // Every step after acceptance names the team that did it.
    for (const step of final.history.filter((s: any) => s.event !== "received")) expect(step.team?.name).toBe(stored.team.name);

    // The person who asked sees the real status with their own key.
    const status = await (await request.get(`${API}/sos/status/${sent.client_id}`)).json();
    expect(status.status).toBe("completed");

    await a.context().close();
    await b.context().close();
  } finally {
    await close(request, admin, sent.id); // no-op once completed
  }
});

test("a team releases a request with a reason; it returns to the shared board and another team takes it", async ({ request }) => {
  const sent = await sendRequest(request, "E2E: release and reassignment");
  const admin = await token(request, ADMIN);
  try {
    const [ta, tb] = await Promise.all([token(request, A), token(request, B)]);
    expect((await request.post(`${API}/sos/${sent.id}/accept`, auth(ta))).status()).toBe(200);
    const released = await request.post(`${API}/sos/${sent.id}/release`, { ...auth(ta), data: { reason: "unable_to_reach" } });
    expect(released.status(), await released.text()).toBe(200);
    expect((await released.json()).status).toBe("available");

    expect((await request.post(`${API}/sos/${sent.id}/accept`, auth(tb))).status()).toBe(200);
    const board = await (await request.get(`${API}/sos`, auth(admin))).json();
    const stored = board.requests.find((r: any) => r.id === sent.id);
    expect(stored.team.name).toBe(B.team);
    expect(stored.releases.at(-1).reason).toBe("unable_to_reach");
    expect(stored.releases.at(-1).team.name).toBe(A.team);
  } finally {
    await close(request, admin, sent.id);
  }
});

test("the rescue page is public but real requests are not; a rescuer cannot use admin routes", async ({ page, request }) => {
  // Not logged in: the page stays open and offers the one-click preview; the request API refuses.
  await page.goto("/rescue");
  await expect(page.getByRole("heading", { name: "Rescue teams and moderators only" })).toBeVisible();
  expect((await request.get(`${API}/sos`)).status()).toBe(401);
  // A rescuer is not an admin.
  const rescuer = await token(request, A);
  expect((await request.get(`${API}/admin/users`, auth(rescuer))).status()).toBe(403);
  expect((await request.get(`${API}/admin/teams`, auth(rescuer))).status()).toBe(403);
});
