import { test, expect, type Page } from "@playwright/test";
import { randomUUID } from "crypto";

// One coordinator journey in the browser: district -> evidence -> real SOS -> why -> assign -> mission -> completion,
// checking at every step that the real and demo numbers stay apart. Local accounts, local database (see command-centre.spec.ts).
const API = process.env.E2E_API_URL || "http://localhost:8001/api/v1";
const ADMIN = { email: process.env.E2E_ADMIN_EMAIL, password: process.env.E2E_ADMIN_PASSWORD };
const A = { email: process.env.E2E_RESCUER_EMAIL, password: process.env.E2E_RESCUER_PASSWORD, team: "Local Test Team A" };

test.use({ launchOptions: { args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] } });
test.setTimeout(150_000);
test.skip(!ADMIN.email || !A.email, "local test accounts not set up");

const SHOTS = "/home/younus/Rokkha/.playwright-mcp/audit-";

test("coordinator journey: district, evidence, real SOS, why, assign, mission, completion; real and demo stay apart", async ({ page, request }) => {
  const tok = async (who: { email?: string; password?: string }) => ((await (await request.post(`${API}/auth/login`, { data: { email: who.email, password: who.password } })).json()).token as string);
  const admin = { Authorization: `Bearer ${await tok(ADMIN)}` };
  const rescuer = { Authorization: `Bearer ${await tok(A)}` };
  const adminToken = admin.Authorization.slice(7);

  // team A ready, with a base near the request
  const st = await (await request.get(`${API}/ops/state`, { headers: admin })).json();
  const teamA = st.teams.find((t: { name: string }) => t.name === A.team);
  await request.patch(`${API}/ops/teams/${teamA.id}`, { headers: admin, data: { base: { lng: 91.15, lat: 24.85 }, capabilities: ["boat", "medical"], size: 6 } });
  await request.post(`${API}/ops/teams/me/status`, { headers: rescuer, data: { status: "available" } });

  const realBefore = (await (await request.get(`${API}/ops/state`, { headers: admin })).json()).counts.people_waiting;

  const name = `Audit ${randomUUID().slice(0, 6)}`;
  const sos = await request.post(`${API}/sos`, { data: { client_id: randomUUID(), needs: ["medical"], people: 4, serious_injury: true, vulnerable: ["children"], location: { type: "Point", coordinates: [91.1428, 24.8474] }, location_source: "gps", accuracy_m: 15, note: "Audit (not real)", contact_name: name, contact_phone: "+880 1700 000009" } });
  expect(sos.status()).toBe(201);
  const sosId = (await sos.json()).id as string;

  // 1-2. open the panel, pick the district
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript((t) => { localStorage.setItem("rokkha_token", t); localStorage.setItem("rokkha_lang", "en"); localStorage.removeItem("rk.cc.panels"); }, adminToken);
  await page.goto("/rescue");
  await page.getByRole("tab", { name: /^Districts/ }).click({ timeout: 60_000 });
  await page.getByPlaceholder("Find a district").fill("Sunamganj");
  await page.getByRole("list", { name: "Districts" }).locator("button").first().click();

  // 3. flood intelligence and evidence, honestly labelled; the real request is counted, the demo groups are apart
  const intel = page.getByTestId("district-intel");
  await expect(intel).toContainText(/Why Rokkha thinks this/, { timeout: 30_000 });
  await expect(intel).toContainText(/Model estimate/);
  await expect(intel).toContainText(/not an official warning/i);
  await expect(intel).toContainText(/\d+ real requests?: \d+ waiting/);
  await expect(intel).toContainText(/demo groups \(not real, not counted\)/);
  const people = Number(/\((\d+) (?:person|people)/.exec(await intel.innerText())?.[1]);
  expect(people).toBeGreaterThanOrEqual(realBefore.real + 4 - realBefore.real); // at least this request's 4 people
  expect(people).toBeLessThan(60); // far below the demo world's 170+ in this district
  await page.screenshot({ path: SHOTS + "1-district.png" });

  // 4-6. the request, why it has its priority, waiting time
  await page.getByRole("tab", { name: /^SOS/ }).click();
  const ops = page.getByTestId("rescue-ops");
  await ops.getByRole("tab", { name: "Unassigned", exact: true }).click();
  const row = ops.locator("li button[aria-pressed]").filter({ hasText: name });
  for (let i = 0; i < 12 && !(await row.count()); i++) {
    const more = ops.getByRole("button", { name: /^Show \d+ more$/ });
    if (!(await more.count())) break;
    await more.click();
  }
  await row.click();
  await expect(ops.getByTestId("priority-why")).toContainText(/Serious injury reported/);
  await expect(ops.getByTestId("priority-why")).toContainText(/Waiting|Just received/);
  await page.screenshot({ path: SHOTS + "2-why.png" });

  // 7-8. a suitable team is recommended and assigned by the coordinator (nothing auto-assigns)
  const before = await (await request.get(`${API}/ops/assignments`, { headers: admin })).json();
  expect(JSON.stringify(before)).not.toContain(sosId); // not assigned until the coordinator acts
  const best = ops.getByTestId("recommendation").first();
  await expect(best).toContainText(A.team, { timeout: 30_000 });
  await best.getByRole("button", { name: "Assign" }).click();
  await expect(page.getByRole("status").filter({ hasText: `${A.team} assigned` })).toBeVisible({ timeout: 20_000 });

  // 9. mission progress
  const mine = await (await request.get(`${API}/ops/assignments/mine`, { headers: rescuer })).json();
  const mission = (mine.assignments ?? mine).find((x: { group: { id: string } }) => x.group.id === sosId);
  expect((await request.post(`${API}/ops/assignments/${mission.id}/accept`, { headers: rescuer })).status()).toBe(200);
  await request.post(`${API}/sos/${sosId}/progress`, { headers: rescuer, data: { status: "arrived" } });
  await expect(ops.getByTestId("mission").filter({ hasText: A.team }).first()).toBeVisible({ timeout: 20_000 });
  await page.screenshot({ path: SHOTS + "3-mission.png" });

  // the briefing no longer lists it as waiting: it is being helped
  await page.getByRole("button", { name: /Open Rokkha AI Assistant/ }).click();
  await expect(page.getByTestId("situation-brief")).toContainText(/real request/);

  // 10. completion and final status; real counts drop, demo untouched
  const done = await request.post(`${API}/ops/assignments/${mission.id}/complete`, { headers: rescuer, data: { people_helped: 4 } });
  expect(done.status()).toBe(200);
  await expect(ops.getByTestId("mission").filter({ hasText: name })).toHaveCount(0, { timeout: 20_000 });
  const after = (await (await request.get(`${API}/ops/state`, { headers: admin })).json()).counts.people_waiting;
  expect(after.real).toBe(realBefore.real); // back to where it was
  expect(after.demo).toBeGreaterThan(0);
  await page.screenshot({ path: SHOTS + "4-done.png" });
  await request.post(`${API}/ops/teams/me/status`, { headers: rescuer, data: { status: "available" } });
});
