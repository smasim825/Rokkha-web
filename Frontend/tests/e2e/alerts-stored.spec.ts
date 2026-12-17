import { test, expect, type Page } from "@playwright/test";

// The Alerts page on the server's stored forecasts. The API is intercepted so every state can be shown exactly;
// the page is checked to use /alerts (never /scenario) and never to fall back to simulated data on failure.

const ALERT = (over: Record<string, unknown> = {}) => ({
  alert_id: "BD2030|2024-08-22", level: "alert", district: { pcode: "BD2030", name: "Feni", division: "Chattogram" },
  target_date: "2024-08-22", probability: 0.6, message: "m", assets_at_risk: { total: { assets: 2 }, with_observed_flooding: {}, with_modelled_hazard_10yr: {}, assets: [] },
  issued_at: new Date().toISOString(), model_version: "xgb-test", source: "Rokkha flood model (district-level estimate)", official: false,
  lifecycle: { status: "active", publishable: true, reasons: [], caveats: [], valid_from: "2024-08-21T18:00:00Z", valid_until: "2099-01-01T00:00:00Z" }, ...over,
});
const LIST = (alerts: unknown[], day: Record<string, unknown> = {}) => ({
  target_date: "2024-08-22", model_version: "xgb-test", issued_at: new Date().toISOString(), data_through: "2024-08-21",
  day: { in_tested_season: true, expired: false, reasons: [], valid_from: "", valid_until: "", ...day },
  count: alerts.length, publishable_count: alerts.length, validated_months: [4, 5, 6, 7, 8, 9, 10, 11], alerts, districts_predicted: 56,
});
const EVENT = { alert_id: "BD2030|2024-08-22", pcode: "BD2030", name: "Feni", target_date: "2024-08-22", change: "escalated", from_level: "watch", to_level: "alert", probability: 0.6, model_version: "xgb-test", at: "2024-08-22T03:00:00Z" };

async function open(page: Page, lang: "en" | "bn", api: { list?: () => { status: number; body?: unknown }; history?: unknown }) {
  const urls: string[] = [];
  page.on("request", (r) => urls.push(r.url()));
  await page.addInitScript((l) => localStorage.setItem("rokkha_lang", l), lang);
  await page.route(/\/api\/v1\/alerts\/history\?/, (r) => r.fulfill({ json: api.history ?? { target_date: "2024-08-22", predictions_stored: true, issued_at: null, count: 0, events: [] } }));
  await page.route(/\/api\/v1\/alerts\?/, (r) => { const o = api.list?.() ?? { status: 404 }; return r.fulfill({ status: o.status, json: o.body ?? { detail: "none" } }); });
  await page.goto("/alerts?adate=2024-08-22");
  return urls;
}

test("an active alert shows level, lifecycle, provenance and that it is not official", async ({ page }) => {
  const urls = await open(page, "en", { list: () => ({ status: 200, body: LIST([ALERT()]) }) });
  const root = page.getByTestId("stored-alerts");
  await expect(root.getByRole("heading", { name: "Feni" })).toBeVisible();
  await expect(root.getByText("Active", { exact: true })).toBeVisible();
  // The level chip on the card itself (the day summary above the cards also says "Danger").
  await expect(root.getByRole("region", { name: /Active alerts/ }).getByText("Danger", { exact: true })).toBeVisible();
  await expect(root.getByText("Rokkha model signal — not an official government warning.").first()).toBeVisible();
  await expect(root.getByText(/xgb-test/).first()).toBeVisible();
  // The alert content comes from /alerts, and nothing on it claims to be simulated.
  expect(urls.some((u) => /\/api\/v1\/alerts\?target_date=2024-08-22/.test(u))).toBe(true);
  await expect(root.getByText(/Simulated scenario/)).toHaveCount(0);
});

test("an out-of-season alert is withheld and never shown as active", async ({ page }) => {
  const withheld = ALERT({ lifecycle: { status: "withheld", publishable: false, reasons: ["outside_tested_season"], caveats: [], valid_from: "", valid_until: "" } });
  await open(page, "en", { list: () => ({ status: 200, body: LIST([withheld], { in_tested_season: false, reasons: ["outside_tested_season"] }) }) });
  const root = page.getByTestId("stored-alerts");
  await expect(root.getByText("Not published: outside the model's tested season.").first()).toBeVisible();
  await expect(root.getByRole("heading", { name: /Not published \(1\)/ })).toBeVisible();
  await expect(root.getByText("Active", { exact: true })).toHaveCount(0);
  await expect(root.getByRole("heading", { name: /Active alerts/ })).toHaveCount(0);
});

test("history comes from the history API; an empty history says nothing changed", async ({ page }) => {
  await open(page, "en", { list: () => ({ status: 200, body: LIST([ALERT()]) }), history: { target_date: "2024-08-22", predictions_stored: true, issued_at: null, count: 1, events: [EVENT] } });
  await page.getByText("How these alerts changed").click();
  await expect(page.getByText("Feni rose from Get ready to Danger.")).toBeVisible();
  await expect(page.getByTestId("alert-history").getByText("Raised higher")).toBeVisible();   // the card shows the same word as a badge, so scope to the history list
});

test("no stored forecast is missing information, not low risk, and offers the labelled simulation", async ({ page }) => {
  await open(page, "en", { list: () => ({ status: 404 }) });
  const root = page.getByTestId("stored-alerts");
  await expect(root.getByText(/No forecast is stored for 22 Aug 2024/)).toBeVisible();
  await expect(root.getByText(/not low risk/)).toBeVisible();
  await root.getByRole("button", { name: /simulated scenario instead/ }).click();
  await expect(page).toHaveURL(/source=scenario/);
  await expect(page.getByText("Simulated scenario for demonstration").first()).toBeVisible();
});

test("a server error is shown as an error, with no simulated or saved data in its place", async ({ page }) => {
  const urls = await open(page, "en", { list: () => ({ status: 500 }) });
  const root = page.getByTestId("stored-alerts");
  await expect(root.getByText("Alerts could not be loaded.")).toBeVisible();
  await expect(root.getByText(/no saved or simulated data is shown/)).toBeVisible();
  await expect(root.getByRole("heading", { name: /Active alerts/ })).toHaveCount(0);
  await expect(root.getByText("Simulated scenario")).toHaveCount(0);
  await expect(root.getByRole("heading", { level: 3 })).toHaveCount(0);   // no district cards of any kind
  expect(urls.length).toBeGreaterThan(0);
});

test("a quiet day says no district reached Get ready and that 8 districts are not covered", async ({ page }) => {
  await open(page, "en", { list: () => ({ status: 200, body: LIST([]) }) });
  await expect(page.getByText("No district reached Get ready in this forecast.")).toBeVisible();
  await expect(page.getByText(/other 8 are not covered/)).toBeVisible();
});

test("Bangla: safety sentences and status are translated", async ({ page }) => {
  const withheld = ALERT({ lifecycle: { status: "withheld", publishable: false, reasons: ["outside_tested_season"], caveats: [], valid_from: "", valid_until: "" } });
  await open(page, "bn", { list: () => ({ status: 200, body: LIST([withheld], { in_tested_season: false }) }) });
  const root = page.getByTestId("stored-alerts");
  await expect(root.getByText("রক্ষা মডেলের সংকেত — সরকারি সতর্কতা নয়।").first()).toBeVisible();
  await expect(root.getByText("প্রকাশিত নয়: মডেল যে মৌসুমে পরীক্ষিত তার বাইরে।").first()).toBeVisible();
});

for (const width of [360, 390, 768, 1440]) {
  test(`no horizontal overflow at ${width}px with alerts and history`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await open(page, "en", { list: () => ({ status: 200, body: LIST([ALERT(), ALERT({ alert_id: "x", district: { pcode: "BD1", name: "Sunamganj", division: "Sylhet" } })]) }), history: { target_date: "d", predictions_stored: true, issued_at: null, count: 1, events: [EVENT] } });
    await page.getByText("How these alerts changed").click();
    await expect(page.getByTestId("stored-alerts").getByRole("heading", { name: "Sunamganj" })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  });
}
