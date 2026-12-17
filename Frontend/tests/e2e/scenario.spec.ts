import { test, expect } from "@playwright/test";

// One picture for every screen: for a chosen day and district, Home, the flood map, Warnings and the
// rescue panel show the same level and the same counts as GET /scenario/day (Phase 1 of the UX overhaul).
// Runs against a local stack in demo mode; override with E2E_CC_BASE_URL / E2E_CC_API_URL.

const BASE = process.env.E2E_CC_BASE_URL || "http://localhost:3300";
const API = process.env.E2E_CC_API_URL || "http://127.0.0.1:8002/api/v1";
const DAY = new Date(Date.now() + (6 + 72) * 3600_000).toISOString().slice(0, 10); // today + 3: water still rising
const NETRAKONA = "BD4572";

test.use({
  baseURL: BASE,
  launchOptions: { args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] },
});
test.describe.configure({ mode: "serial" });
test.setTimeout(120_000);

type Counts = { low: number; get_ready: number; danger: number; no_data: number };
type Row = { pcode: string; name: string; level: string };
const WORD: Record<string, string> = { low: "Low risk", get_ready: "Get ready", danger: "Danger" };

let counts: Counts;
let netrakona: Row;

test.beforeAll(async ({ request }) => {
  const week = await (await request.get(`${API}/scenario`)).json();
  test.skip(week.mode !== "demo", "the backend is in live mode");
  const day = await (await request.get(`${API}/scenario/day?day=${DAY}`)).json();
  counts = day.counts;
  netrakona = day.predictions.find((p: Row) => p.pcode === NETRAKONA);
  expect(netrakona.name).toBe("Netrakona");
});

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    try {
      localStorage.setItem("rokkha_lang", "en");
    } catch {}
  });
});

test("Home shows the day's danger and get-ready counts", async ({ page }) => {
  await page.goto(`/?day=${DAY}`);
  const line = page.getByText("districts in Danger").locator("xpath=..");
  await expect(line).toContainText(String(counts.danger), { timeout: 30_000 });
  await expect(page.getByText("to Get ready").locator("xpath=..")).toContainText(String(counts.get_ready));
});

test("the flood map shows the same counts and keeps the day in the address", async ({ page }) => {
  await page.goto(`/map?day=${DAY}&layer=forecast`);
  const summary = page.locator('section[aria-labelledby="rk-day-summary"]');
  await expect(summary).toBeVisible({ timeout: 60_000 });
  const tiles = summary.locator("ul").first().locator("li");
  await expect(tiles).toHaveCount(3);
  await expect(tiles.nth(0)).toContainText(`${counts.low}Low risk`);
  await expect(tiles.nth(1)).toContainText(`${counts.get_ready}Get ready`);
  await expect(tiles.nth(2)).toContainText(`${counts.danger}Danger`);

  // Moving between pages keeps the shared day.
  await page.getByRole("link", { name: "Alerts", exact: true }).or(page.getByRole("button", { name: "Alerts", exact: true })).first().click();
  await expect(page).toHaveURL(new RegExp(`/alerts\\?day=${DAY}`));
});

test("Warnings: one card per flagged district, a mini map per day, same level words, no demo labels", async ({ page }) => {
  await page.goto(`/alerts?day=${DAY}&source=scenario`);
  await expect(page.getByRole("heading", { level: 1, name: "Alerts", exact: true })).toBeVisible({ timeout: 30_000 });
  const cards = page.locator("li[data-warning]");
  await expect(cards.first()).toBeVisible();
  const more = page.getByRole("button", { name: /^Show all/ });
  while ((await more.count()) > 0) await more.first().click();
  await expect(cards).toHaveCount(counts.danger + counts.get_ready);
  await expect(page.locator('section[aria-labelledby="rk-w-week"] ol > li')).toHaveCount(8);
  const card = cards.filter({ hasText: "Netrakona" });
  await expect(card).toContainText(WORD[netrakona.level]);
  await expect(page.getByText("ALERT", { exact: true })).toHaveCount(0);
  await expect(page.getByText(/simulated|demo/i)).toHaveCount(0);
});

test("the rescue panel marks Netrakona with the map's level for the scenario's today", async ({ page, request }) => {
  const res = await request.post(`${API}/auth/demo`, { data: { role: "admin" } });
  test.skip(!res.ok(), "one-click demo entry is switched off");
  const token = (await res.json()).token as string;
  const today = await (await request.get(`${API}/scenario`)).json();
  const row = today.days.find((d: { date: string }) => d.date === today.today).predictions.find((p: Row) => p.pcode === NETRAKONA);
  await page.addInitScript((t) => localStorage.setItem("rokkha_token", t), token);
  await page.goto("/rescue");
  const item = page.locator(`[data-cc-district="${NETRAKONA}"]`);
  await expect(item).toBeVisible({ timeout: 60_000 });
  await expect(item).toContainText(WORD[row.level]);
});
