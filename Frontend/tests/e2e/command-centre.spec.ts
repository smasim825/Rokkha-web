import { test, expect, type Page } from "@playwright/test";

// The moderator's Command centre, end to end, as the one-click demo Moderator (spec 6.2, 6.6, 6.11).
// Runs against the plan's LOCAL stack: backend on :8002 (dev database, demo world on) and a dev server on
// :3300 pointing at it (see .superpowers/sdd/2026-12-07-rescue-command-centre/local-stack.md).
// Override with E2E_CC_BASE_URL / E2E_CC_API_URL.

const BASE = process.env.E2E_CC_BASE_URL || "http://localhost:3300";
const API = process.env.E2E_CC_API_URL || "http://127.0.0.1:8002/api/v1";

test.use({
  baseURL: BASE,
  // MapLibre needs WebGL; headless Chrome gets it through SwiftShader.
  launchOptions: { args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] },
});
test.describe.configure({ mode: "serial" });
test.setTimeout(120_000);

async function enterAsDemoModerator(page: Page) {
  const res = await page.request.post(`${API}/auth/demo`, { data: { role: "admin" } });
  test.skip(res.status() === 404, "one-click demo entry is switched off on this backend");
  expect(res.ok(), await res.text()).toBeTruthy();
  const token = (await res.json()).token as string;
  const state = await page.request.get(`${API}/ops/state`, { headers: { Authorization: `Bearer ${token}` } });
  test.skip(!(await state.json()).demo_world, "the demo world is switched off on this backend");
  await page.addInitScript((t) => {
    try {
      localStorage.setItem("rokkha_token", t);
      localStorage.setItem("rokkha_lang", "en");
      localStorage.removeItem("rk.cc.panels");
    } catch {}
  }, token);
  await page.goto("/rescue");
  await expect(page.getByRole("tab", { name: "Moderator panel" })).toHaveAttribute("aria-selected", "true", { timeout: 60_000 });
  await expect(page.locator(".rk-cm-team").first()).toBeVisible({ timeout: 60_000 });
}

/** Zoom in through the people bubbles until single pins show, then click one. */
async function clickAPerson(page: Page) {
  for (let i = 0; i < 8; i++) {
    if (await page.locator(".rk-cm-person").count()) break;
    await page.evaluate(() => (document.querySelector(".rk-cm-cluster") as HTMLElement | null)?.click());
    await page.waitForTimeout(1200);
  }
  await expect(page.locator(".rk-cm-person").first()).toBeAttached();
  await page.evaluate(() => (document.querySelector(".rk-cm-person") as HTMLElement).click());
}

test("demo moderator sends a demo team to a demo person", async ({ page }) => {
  await enterAsDemoModerator(page);

  // Core first: three numbers, a one-line team summary, a chat button.
  const stats = page.getByRole("region", { name: "Live numbers" });
  await expect(stats).toContainText("areas need help");
  await expect(stats).toContainText("people waiting");
  await expect(stats).toContainText("teams active");

  // The demo moderator gets no demo-world switch and no More menu (spec 6.6).
  await expect(page.getByRole("button", { name: "Settings and more" })).toHaveCount(0);
  await expect(page.getByRole("switch", { name: /Demo world/ })).toHaveCount(0);
  await expect(page.getByRole("menuitem", { name: /Facilities/ })).toHaveCount(0);

  // Open the Teams list in the left panel and pick a demo team, preferring one that is free.
  await page.getByRole("tab", { name: /^Teams/ }).click();
  await expect(page.locator("[data-cc-team]")).toHaveCount(3);
  await expect(page.locator(".rk-cm-team")).toHaveCount(3);
  // Only a team with a known position (base or live) can be sent; a demo team without a base is listed but not drawn.
  const placed = '[data-cc-team][data-demo="true"][data-placed="true"]';
  const free = page.locator(`${placed}[data-status="available"], ${placed}[data-status="returning"]`);
  const row = (await free.count()) ? free.first() : page.locator(placed).first();
  const teamName = (await row.getAttribute("data-name"))!;
  await row.click();

  // One card, one main button: Send → pick a person on the map.
  const card = page.getByRole("region", { name: "Selected" });
  await expect(card).toContainText(teamName);
  await card.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByText(/Click a person/)).toBeVisible();
  await clickAPerson(page);

  const confirm = page.getByRole("region", { name: "Send a team" });
  await expect(confirm).toContainText(teamName);
  await expect(confirm).toContainText(/km/, { timeout: 20_000 });
  await confirm.getByRole("button", { name: new RegExp(`^Send ${teamName}`) }).click();
  await expect(page.getByRole("status").filter({ hasText: `${teamName} is on the way` })).toBeVisible({ timeout: 20_000 });

  // The team list shows it en route.
  const list = page.getByRole("region", { name: "Teams" });
  if (!(await list.isVisible())) await page.getByRole("tab", { name: /^Teams/ }).click();
  await expect(page.locator(`[data-cc-team][data-name="${teamName}"]`)).toContainText("en route", { timeout: 15_000 });

  // The moderator panel has no chat any more: rescue operations took its place.
  await expect(page.getByRole("tab", { name: /^Chat/ })).toHaveCount(0);
});

test("rescue ops: pick a group, see ranked teams with reasons, assign the best one, see the mission", async ({ page }) => {
  await enterAsDemoModerator(page);
  const ops = page.getByTestId("rescue-ops");
  await page.getByRole("tab", { name: /^Rescue ops/ }).click();
  await expect(ops).toContainText("Unassigned groups");

  // B: the unassigned groups list; picking one shows C: the ranked teams.
  await ops.getByRole("tab", { name: "Unassigned", exact: true }).click();
  await ops.locator("li button[aria-pressed]").first().click();
  const best = ops.getByTestId("recommendation").first();
  await expect(best).toBeVisible({ timeout: 30_000 });
  await expect(best).toContainText("#1");
  await expect(best).toContainText("Route safety unverified");
  await expect(ops).not.toContainText(/Safe route/);
  const teamName = (await best.locator("span.truncate").first().textContent())!.trim();

  // Assign: the team is told, the mission shows as assigned (or already accepted by the simulated team).
  await best.getByRole("button", { name: "Assign" }).click();
  await expect(page.getByRole("status").filter({ hasText: `${teamName} assigned` })).toBeVisible({ timeout: 20_000 });
  const mission = ops.getByTestId("mission").filter({ hasText: teamName }).first();
  await expect(mission).toContainText(/Assigned|Accepted/, { timeout: 20_000 });
  await mission.getByRole("button", { name: /History/ }).click();
  await expect(mission).toContainText("(moderator)");

  // D: cancel it again so the demo world is left as it was.
  await mission.getByRole("button", { name: "Cancel" }).click();
  await mission.getByRole("button", { name: "Cancel assignment" }).click();
  await expect(page.getByRole("status").filter({ hasText: "cancelled" })).toBeVisible({ timeout: 20_000 });
});

test("a team member sees the shared live map, their team card and a chat button", async ({ page }) => {
  const res = await page.request.post(`${API}/auth/demo`, { data: { role: "rescuer" } });
  test.skip(res.status() === 404, "one-click demo entry is switched off on this backend");
  const token = (await res.json()).token as string;
  await page.addInitScript((t) => {
    try {
      localStorage.setItem("rokkha_token", t);
      localStorage.setItem("rokkha_lang", "en");
    } catch {}
  }, token);
  await page.goto("/rescue");
  await expect(page.getByRole("tab", { name: "My team" })).toHaveAttribute("aria-selected", "true", { timeout: 60_000 });
  // No moderator tab for a team member.
  await expect(page.getByRole("tab", { name: "Moderator panel" })).toHaveCount(0);
  // Core first: the map with teams and the member's own team card.
  await expect(page.locator(".rk-cm-team").first()).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole("region", { name: "My team" })).toContainText("Rokkha Rapid Response Team");
  // Chat is one click away; a demo account only gets the demo channel.
  await page.getByRole("button", { name: /^Chat/ }).click();
  await expect(page.getByRole("region", { name: /Chat/ }).first()).toBeVisible();
  // The SOS board tab reads the same data.
  await page.getByRole("tab", { name: "SOS board" }).click();
  await expect(page.getByRole("tab", { name: "SOS board" })).toHaveAttribute("aria-selected", "true");
});

test("visitors get the rescue login, not the live map, and /admin is gone", async ({ page }) => {
  let opsCalls = 0;
  page.on("request", (r) => {
    if (r.url().includes("/ops/")) opsCalls++;
  });
  await page.addInitScript(() => {
    try {
      localStorage.removeItem("rokkha_token");
      localStorage.setItem("rokkha_lang", "en");
    } catch {}
  });
  await page.goto("/rescue");
  // Live missions are for rescue teams and moderators only: one Rescue login button instead.
  await expect(page.getByRole("button", { name: /Rescue login/ }).first()).toBeVisible({ timeout: 60_000 });
  await expect(page.locator(".rk-cm-team")).toHaveCount(0);
  // Not in the main menu any more.
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: "Live missions" })).toHaveCount(0);
  expect(opsCalls).toBe(0);
  const admin = await page.goto("/admin");
  expect(admin?.status()).toBe(404);
});

test("the Live missions map tab shows every team read-only", async ({ page }) => {
  await enterAsDemoModerator(page);
  await page.getByRole("tab", { name: "Live missions map" }).click();
  await expect(page.getByRole("tab", { name: "Live missions map" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("region", { name: "Live numbers" })).toContainText("teams active", { timeout: 60_000 });
  await expect(page.locator(".rk-cm-team").first()).toBeVisible({ timeout: 60_000 });
  // Read-only: no send buttons, no chat.
  await expect(page.getByRole("button", { name: /^Send/ })).toHaveCount(0);
});
