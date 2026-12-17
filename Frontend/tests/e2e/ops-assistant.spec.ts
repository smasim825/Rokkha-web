import { test, expect, type Page } from "@playwright/test";

// The operations assistant in the Rescue room: comparing plans, what the map shows for each, and that nothing is
// dispatched before the moderator confirms. The intelligence answers and the assignment write are intercepted, so
// the test is deterministic and changes no data. The calculations themselves are tested in the backend
// (tests/test_ops_intelligence.py).
const API = process.env.E2E_API_URL || "http://localhost:8001/api/v1";

test.use({ launchOptions: { args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] } });
test.setTimeout(120_000);

const w = (en: string) => ({ en, bn: en });
const member = (id: string, name: string, lng: number, role: "lead" | "support") => ({
  team_id: id, name, color: "#247A5B", role, responsibility: w(`${role} duties`),
  distance_m: 12400, eta_s: 2980, distance_source: "road", straight_m: 9800, dry_road_s: 1500,
  position: { lng, lat: 24.7 }, route: [[lng, 24.7], [91.2, 24.8], [91.14, 24.85]], alternative: null,
});
const plan = (id: string, score: number, teams: ReturnType<typeof member>[]) => ({
  id, recommended: id === "A", kinds: [], labels: [w(`Option ${id}`)], why: w(`Why ${id}`), score, reach: 1,
  breakdown: [{ key: "capability", weight: 30, points: 24 }], first_eta_s: 2980,
  resources: { teams: teams.length, rescuers: 6, people: 4, equipment: [] },
  pros: [w("Arrives first")], cons: [w("No backup")], risks: [w("Route safety is unverified")], contingencies: [w("Switch to another team")], teams,
});
const intelligence = (groupId: string) => ({
  group_id: groupId, kind: "demo_person", demo: true, point: { lng: 91.14, lat: 24.85 },
  assessment: {
    facts: [{ key: "people", basis: "reported", label: w("People"), value: w("4") }, { key: "water", basis: "unknown", label: w("Water depth"), value: w("Not known") }],
    missing: [w("Water depth at the site")], hazards: [],
  },
  teams: [
    { team_id: "t1", name: "Plan Team One", color: "#247A5B", capabilities: ["boat"], equipment: [], size: 6, available: true, unavailable_reason: null, position: { lng: 91.3, lat: 24.7 }, straight_m: 9800, travel: { distance_m: 12400, eta_s: 2980, source: "road" } },
    { team_id: "t2", name: "Plan Team Two", color: "#173D32", capabilities: ["medical"], equipment: [], size: 4, available: true, unavailable_reason: null, position: { lng: 91.0, lat: 24.7 }, straight_m: 14000, travel: { distance_m: 18200, eta_s: 4368, source: "estimate" } },
    { team_id: "t3", name: "Plan Team Three", color: "#999999", capabilities: [], equipment: [], size: null, available: false, unavailable_reason: "On another mission" },
  ],
  plans: [plan("A", 78, [member("t1", "Plan Team One", 91.3, "lead")]), plan("B", 71, [member("t2", "Plan Team Two", 91.0, "lead"), member("t1", "Plan Team One", 91.3, "support")])],
  no_plan: null, assignment: null, method: { planning_speed_kmh: 15, note: w("A suitability score, not a chance of success.") },
  ai_available: false, generated_at: new Date().toISOString(),
});

async function open(page: Page, token: string) {
  const writes: { team_id: string; group_id: string; note?: string }[] = [];
  await page.route("**/ops/intelligence?**", (route) => route.fulfill({ json: intelligence(new URL(route.request().url()).searchParams.get("group_id")!) }));
  await page.route("**/ops/intelligence/ask", (route) => route.fulfill({ json: { source: "unavailable", text: null, reason: "not_configured" } }));
  await page.route("**/ops/assignments", (route) => {
    if (route.request().method() !== "POST") return route.continue();
    writes.push(route.request().postDataJSON());
    return route.fulfill({ status: 201, json: {} });
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript((t) => { localStorage.setItem("rokkha_token", t); localStorage.setItem("rokkha_lang", "en"); localStorage.removeItem("rk.cc.panels"); }, token);
  await page.goto("/rescue");
  await page.getByTestId("queue-request").first().click({ timeout: 60_000 });
  await page.getByTestId("dispatch-view-plans").click();
  await expect(page.getByTestId("ops-assistant")).toBeVisible({ timeout: 30_000 });
  return writes;
}

test.describe("operations assistant", () => {
  let token = "";
  test.beforeEach(async ({ request }) => {
    const session = await request.post(`${API}/auth/demo`, { data: { role: "admin" } });
    expect(session.ok()).toBeTruthy();
    token = (await session.json()).token as string;
  });

  test("shows the assessment, compares plans and draws the selected one on the map", async ({ page }) => {
    await open(page, token);
    const panel = page.getByTestId("ops-assistant");
    await expect(panel).toContainText("Water depth at the site");
    await expect(panel).toContainText("Unknown");
    await expect(page.getByTestId("ops-plan")).toHaveCount(2);
    const a = page.locator('[data-testid="ops-plan"][data-plan="A"]');
    for (const text of ["78", "Arrives first", "No backup", "Route safety is unverified", "Switch to another team", "How the score is made"]) await expect(a).toContainText(text);

    const markers = page.getByTestId("plan-marker");
    await expect(markers).toHaveCount(1, { timeout: 30_000 });
    await expect(markers.first()).toContainText("Proposed: Plan Team One");

    await page.locator('[data-plan="B"] button').click();
    await expect(markers).toHaveCount(2);
    await expect(markers.filter({ hasText: "Proposed: Plan Team Two" })).toHaveCount(1);

    await page.getByTestId("dispatch-view-quick").click();
    await expect(markers).toHaveCount(0);
  });

  test("nothing is dispatched until the moderator confirms", async ({ page }) => {
    const writes = await open(page, token);
    await page.getByTestId("ops-review").click();
    await expect(page.getByTestId("ops-confirm")).toContainText("Plan Team One");
    expect(writes).toHaveLength(0);

    // Choosing another plan withdraws the pending confirmation.
    await page.locator('[data-plan="B"] button').click();
    await expect(page.getByTestId("ops-confirm")).toHaveCount(0);
    expect(writes).toHaveLength(0);

    await page.getByTestId("ops-review").click();
    await page.getByTestId("ops-confirm").click();
    await expect.poll(() => writes.length).toBe(1);
    expect(writes[0].team_id).toBe("t2");
    expect(writes[0].note).toContain("Plan B (suitability 71)");
  });

  test("works without the language model", async ({ page }) => {
    const writes = await open(page, token);
    const input = page.getByLabel("Your question about this request");
    await input.fill("Dispatch Plan Team One now");
    await expect(input).toHaveValue("Dispatch Plan Team One now");
    await page.getByTestId("ops-assistant").getByRole("button", { name: "Ask", exact: true }).click();
    await expect(page.getByTestId("ops-assistant")).toContainText("not switched on for this server");
    await expect(page.getByTestId("ops-plan")).toHaveCount(2);
    expect(writes).toHaveLength(0);
  });
});
