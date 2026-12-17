import { test, expect, type Page } from "@playwright/test";

// The district evidence panel against the REAL local API and the genuine local records (no fixtures): stored forecasts for
// 2024-08-22 (17 alerts, made from ERA5/GloFAS ingested through the real pipeline), and 2026-12-15 (a real out-of-season day with no alert).
// The only interception is the error-state test, which aborts the request on purpose.
const API = process.env.E2E_API_URL || "http://localhost:8001/api/v1";
const ALERT_DAY = "2024-08-22";
const QUIET_DAY = "2026-12-15";
const EMPTY_DAY = "2026-12-28";   // nothing stored

test.use({ launchOptions: { args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] } });
test.setTimeout(120_000);

async function open(page: Page, day: string, lang: "en" | "bn" = "en", width = 1440) {
  await page.setViewportSize({ width, height: 900 });
  await page.addInitScript((l) => localStorage.setItem("rokkha_lang", l), lang);
  await page.goto(`/alerts?adate=${day}`);
  await expect(page.getByTestId("stored-alerts")).toBeVisible({ timeout: 30_000 });
}

const noOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);

test("an alert's evidence panel shows the same ids, level and status as the Alerts page and the API", async ({ page, request }) => {
  const alerts = await (await request.get(`${API}/alerts?target_date=${ALERT_DAY}&min_level=watch`)).json();
  const first = alerts.alerts[0];

  await open(page, ALERT_DAY);
  const disclosure = page.getByTestId(`evidence-disclosure-${first.district.pcode}`);
  await expect(disclosure).toBeVisible({ timeout: 30_000 });
  await disclosure.getByText("Evidence behind this alert").click();

  const panel = disclosure.getByTestId("district-evidence");
  await expect(panel).toBeVisible({ timeout: 30_000 });
  await expect(panel.getByTestId("evidence-prediction-id")).toHaveText(first.alert_id);
  await expect(panel.getByTestId("evidence-alert-id")).toHaveText(first.alert_id);
  await expect(panel.getByTestId("evidence-forecast")).toContainText(first.model_version);
  // The alert's lifecycle is the same as the card's: this day is over, so it is expired, with the same reason.
  await expect(panel.getByTestId("evidence-alert-status")).toHaveText("Expired");
  await expect(panel.getByTestId("evidence-alert-reasons")).toContainText("no longer a current alert");
  await expect(panel.getByTestId("evidence-alert-history")).toContainText("reached");
  await expect(panel).toContainText("not an official government warning");
  // 2024's alerts are read today: the trust summary says it describes today's stored data, not that forecast day.
  await expect(panel.getByTestId("evidence-trust-asof")).toContainText("not on the forecast day");
});

test("evidence items are labelled by kind: hazard is a fixed map, river is modelled and regional unless verified local", async ({ page }) => {
  await open(page, ALERT_DAY);
  await page.getByTestId("district-lookup-select").selectOption("BD1004");   // Barguna: its river point is far away (not_local)
  const panel = page.getByTestId("district-lookup").getByTestId("district-evidence");
  await expect(panel).toBeVisible({ timeout: 30_000 });

  for (const id of ["rain", "river", "satellite", "hazard", "rain_forecast"]) await expect(panel.getByTestId(`evidence-${id}`)).toBeVisible();
  await expect(panel.getByTestId("evidence-hazard")).toContainText("Past hazard map");
  await expect(panel.getByTestId("evidence-hazard")).toContainText("not today's situation");
  await expect(panel.getByTestId("evidence-hazard-status")).toHaveText("Fixed map");
  await expect(panel.getByTestId("evidence-river")).toContainText("Model estimate");
  await expect(panel.getByTestId("evidence-river")).toContainText("No verified local river");
  await panel.getByTestId("evidence-river").getByText("Source and limits").click();
  await expect(panel.getByTestId("evidence-river")).toContainText("regional river, not a verified local reading");
  await expect(panel.getByTestId("evidence-river")).toContainText("not a gauge reading");
  await expect(panel.getByTestId("evidence-rain_forecast-status")).toHaveText("Not available");   // the stored forecast does not cover 2024
  await expect(panel.getByTestId("evidence-missing")).toContainText("Missing is not zero");
});

test("a day with no stored forecast says so and never reads as low risk", async ({ page }) => {
  await open(page, EMPTY_DAY);
  await expect(page.getByText("No forecast is stored for")).toBeVisible();
  await page.getByTestId("district-lookup-select").selectOption({ label: "Sunamganj" });
  const panel = page.getByTestId("district-lookup").getByTestId("district-evidence");
  await expect(panel.getByTestId("evidence-forecast-none")).toHaveText("No forecast");
  await expect(panel.getByTestId("evidence-forecast")).toContainText("does not mean low risk");
  await expect(panel.getByTestId("evidence-alert-status")).toHaveText("No decision");
  await expect(panel.getByTestId("evidence-forecast")).not.toContainText("Low risk");
});

test("a district the model does not cover is not shown as low risk", async ({ page }) => {
  await open(page, ALERT_DAY);
  await page.getByTestId("district-lookup-select").selectOption({ label: "Khulna (no model forecast)" });
  const panel = page.getByTestId("district-lookup").getByTestId("district-evidence");
  await expect(panel.getByTestId("evidence-forecast")).toContainText("does not forecast this district", { timeout: 30_000 });
  await expect(panel.getByTestId("evidence-forecast")).toContainText("does not mean low risk");
});

test("a real quiet out-of-season day: a forecast exists, no alert, and the data trust summary is shown", async ({ page, request }) => {
  const api = await (await request.get(`${API}/evidence/districts/BD6090?target_date=${QUIET_DAY}`)).json();
  await open(page, QUIET_DAY);
  await page.getByTestId("district-lookup-select").selectOption({ label: "Sunamganj" });
  const panel = page.getByTestId("district-lookup").getByTestId("district-evidence");
  await expect(panel.getByTestId("evidence-prediction-id")).toHaveText(api.forecast.prediction_id, { timeout: 30_000 });
  await expect(panel.getByTestId("evidence-alert-status")).toHaveText("No alert");
  await expect(panel.getByTestId("evidence-trust-summary")).toContainText(/forecast can be built|cannot be built/);
  await expect(panel.getByTestId("evidence-input-notes")).toContainText("weather-model analysis");
});

test("the evidence endpoint failing shows an error with retry, not an empty panel", async ({ page }) => {
  await open(page, ALERT_DAY);
  await page.route(/\/api\/v1\/evidence\/districts\/BD\d+/, (r) => r.abort());
  await page.getByTestId("district-lookup-select").selectOption({ label: "Sunamganj" });
  await expect(page.getByTestId("evidence-error")).toContainText("could not be loaded");
  await expect(page.getByTestId("evidence-error")).toContainText("does not mean there is no risk");
  await page.unroute(/\/api\/v1\/evidence\/districts\/BD\d+/);
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByTestId("evidence-forecast")).toBeVisible({ timeout: 30_000 });
});

test("Bangla: the panel is in Bangla and keeps the same statements", async ({ page }) => {
  await open(page, ALERT_DAY, "bn", 390);
  await page.getByTestId("district-lookup-select").selectOption({ index: 1 });
  const panel = page.getByTestId("district-lookup").getByTestId("district-evidence");
  await expect(panel.getByTestId("evidence-forecast")).toContainText("পূর্বাভাস", { timeout: 30_000 });
  await expect(panel.getByTestId("evidence-hazard")).toContainText("আজকের অবস্থা নয়");
  await expect(panel.getByTestId("evidence-river")).toContainText("মডেলের হিসাব");
  await expect(panel).toContainText("সরকারি সতর্কতা নয়");
  expect(await noOverflow(page)).toBe(true);
});

for (const width of [360, 390, 768, 1024, 1280, 1440]) {
  test(`no horizontal overflow at ${width}px with every section and detail open`, async ({ page }) => {
    await open(page, ALERT_DAY, "en", width);
    await page.getByTestId("district-lookup-select").selectOption({ label: "Sunamganj" });
    const panel = page.getByTestId("district-lookup").getByTestId("district-evidence");
    await expect(panel.getByTestId("evidence-river")).toBeVisible({ timeout: 30_000 });
    await panel.evaluate((el) => el.querySelectorAll("details").forEach((d) => (d.open = true)));
    expect(await noOverflow(page)).toBe(true);
    const box = await panel.boundingBox();
    expect(box!.x + box!.width).toBeLessThanOrEqual(width + 1);
  });
}

test("keyboard: the evidence disclosure opens with Enter and the panel's details with Space", async ({ page, request }) => {
  const alerts = await (await request.get(`${API}/alerts?target_date=${ALERT_DAY}&min_level=watch`)).json();
  const pcode = alerts.alerts[0].district.pcode;
  await open(page, ALERT_DAY);
  const summary = page.getByTestId(`evidence-disclosure-${pcode}`).locator("summary");
  await summary.focus();
  await expect(summary).toBeFocused();
  await page.keyboard.press("Enter");
  const panel = page.getByTestId(`evidence-disclosure-${pcode}`).getByTestId("district-evidence");
  await expect(panel).toBeVisible({ timeout: 30_000 });
  const inner = panel.getByTestId("evidence-hazard").locator("summary");
  await inner.focus();
  await page.keyboard.press("Space");
  await expect(panel.getByTestId("evidence-hazard")).toContainText("Applies to");
});

test("AI Performance explains why floods are missed, from the real review, in English and Bangla", async ({ page, request }) => {
  const review = await (await request.get(`${API}/predictions/model/review`)).json();
  const t = review.missed_floods.periods[0];
  expect(t.at_watch.floods_missed).toBe(41);   // reproduced from the delivered model, not typed in

  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto("/intelligence");
  await page.getByRole("tab", { name: "Limitations" }).click();
  const note = page.getByTestId("missed-floods-note");
  await expect(note).toBeVisible({ timeout: 30_000 });
  await expect(note).toContainText("68 of 109 floods in 2023–24 (62%)");
  await expect(note).toContainText("127 false alarms");
  await expect(note).toContainText("The line has not been changed");
  expect(await noOverflow(page)).toBe(true);

  await page.addInitScript(() => localStorage.setItem("rokkha_lang", "bn"));
  await page.goto("/intelligence");
  await page.getByRole("tab", { name: "সীমাবদ্ধতা" }).click();
  await expect(page.getByTestId("missed-floods-note")).toContainText("রেখা বদলানো হয়নি", { timeout: 30_000 });
  expect(await noOverflow(page)).toBe(true);
});
