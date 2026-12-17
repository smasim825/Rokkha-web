import { test, expect } from "@playwright/test";

// M08: the AI page leads with how well the model works (numbers from the server's model record, never typed in),
// and an empty Alerts day offers a way to the latest real day with warnings (GET /alerts/latest).
const API = process.env.E2E_API_URL || "http://localhost:8001/api/v1";

test.use({ launchOptions: { args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] } });
test.setTimeout(120_000);

for (const lang of ["en", "bn"] as const) {
  test(`AI page shows the model against simple rules, and its weakness at new floods (${lang})`, async ({ page, request }) => {
    const model = (await (await request.get(`${API}/predictions/model`)).json()).model;
    const onset = model.test_results.onset_days.model;
    await page.addInitScript((l) => localStorage.setItem("rokkha_lang", l), lang);
    await page.goto("/intelligence");
    const summary = page.getByRole("region", { name: lang === "en" ? "How well it works" : "এটি কতটা ভালো কাজ করে" });
    await expect(summary).toBeVisible({ timeout: 30_000 });
    // It comes before the explanatory blocks.
    const first = await page.locator("section[aria-labelledby]").first().getAttribute("aria-labelledby");
    expect(first).toBe("rk-ai-results");
    const box = page.getByTestId("ai-onset");
    await expect(box).toContainText(lang === "en" ? "Weak at new floods" : "নতুন বন্যায় দুর্বল");
    if (lang === "en") {
      await expect(box).toContainText(`Of ${onset.floods} new floods`);
      await expect(box).toContainText(`the Danger level caught ${onset.at_alert.floods_caught}`);
      await expect(summary).toContainText("PR-AUC");
    }
    // The duplicate live-sources table is gone; it lives on Rain and rivers.
    await expect(page.getByRole("link", { name: lang === "en" ? /Rain and rivers, Sources/ : /তথ্যসূত্র/ })).toHaveAttribute("href", "/hydro?section=sources");
  });
}

test("an empty warnings day leads to the latest real day with warnings", async ({ page, request }) => {
  const latest = await (await request.get(`${API}/alerts/latest`)).json();
  test.skip(!latest.latest_day_with_alerts, "no stored day with warnings in this database");
  await page.addInitScript(() => localStorage.setItem("rokkha_lang", "en"));
  await page.goto("/alerts?adate=2026-12-16");
  await expect(page.getByRole("heading", { level: 1, name: "Alerts", exact: true })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("tab", { name: "Real forecasts" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByText(/No forecast is stored/)).toBeVisible({ timeout: 30_000 });
  const go = page.getByTestId("latest-alert-day");
  await go.click();
  await expect(page.getByText(/No forecast is stored/)).toHaveCount(0, { timeout: 30_000 });
  const listed = await (await request.get(`${API}/alerts?target_date=${latest.latest_day_with_alerts}`)).json();
  const name = listed.alerts.find((a: any) => a.lifecycle?.publishable !== false)?.district?.name ?? listed.alerts[0].district.name;
  await expect(page.getByTestId("stored-alerts")).toContainText(name);
});

// M08 visuals (inspired by the reference design, real data only).
test("home shows real rain and river cards and one tile per main task", async ({ page, request }) => {
  const rain = await (await request.get(`${API}/ingestion/rain-forecast/summary?hours=24`)).json();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => localStorage.setItem("rokkha_lang", "en"));
  await page.goto("/");
  const r = page.getByTestId("glance-rain");
  await expect(r).toContainText("Forecast", { timeout: 30_000 });
  const usable = rain.districts.filter((d: any) => d.total_mm != null && d.hours_covered >= 20);
  const notable = usable.filter((d: any) => d.total_mm >= 10).length;
  await expect(r).toContainText(notable > 0 ? `${notable} of ${usable.length} districts` : "No district expects 10 mm or more");
  await expect(r).toHaveAttribute("href", "/hydro?section=rain");
  const rv = page.getByTestId("glance-rivers");
  await expect(rv).toContainText("Modelled");
  await expect(rv).toContainText("not a gauge reading");
  await expect(rv).toContainText(/Rising at \d+ of \d+ river points|No recent river values/, { timeout: 30_000 });
  const tiles = page.getByTestId("home-tiles").getByRole("button");
  await expect(tiles).toHaveCount(6);
  await tiles.filter({ hasText: /^Alerts/ }).click();
  await expect(page).toHaveURL(/\/alerts/);
  // The demonstration strip sits above the header, not under it.
  await page.goto("/");
  const bar = await page.getByTestId("mode-bar").boundingBox();
  const logo = await page.locator("header").first().boundingBox();
  expect(bar && logo && bar.y + bar.height <= logo.y + 1).toBeTruthy();
});

test("phones get a bottom bar on content pages, not on the full-screen map", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => localStorage.setItem("rokkha_lang", "bn"));
  await page.goto("/safety");
  const nav = page.getByTestId("bottom-nav");
  await expect(nav).toBeVisible({ timeout: 30_000 });
  await expect(nav.getByRole("button", { name: "আমার ঝুঁকি" })).toHaveAttribute("aria-current", "page");
  await nav.getByRole("button", { name: "সতর্কতা" }).click();
  await expect(page).toHaveURL(/\/alerts/);
  await page.goto("/map");
  await expect(page.getByTestId("bottom-nav")).toHaveCount(0);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/safety");
  await expect(page.getByTestId("bottom-nav")).toBeHidden();
});

test("a warnings day opens with counts and district chips that jump to the cards", async ({ page, request }) => {
  const latest = await (await request.get(`${API}/alerts/latest`)).json();
  test.skip(!latest.latest_day_with_alerts, "no stored day with warnings in this database");
  const listed = await (await request.get(`${API}/alerts?target_date=${latest.latest_day_with_alerts}`)).json();
  const pub = listed.alerts.filter((a: any) => a.lifecycle?.publishable);
  await page.addInitScript(() => localStorage.setItem("rokkha_lang", "en"));
  await page.goto(`/alerts?adate=${latest.latest_day_with_alerts}`);
  const glance = page.getByTestId("alerts-glance");
  await expect(glance).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("glance-danger")).toContainText(String(pub.filter((a: any) => a.level === "alert").length));
  await expect(page.getByTestId("glance-held")).toContainText(String(listed.alerts.length - pub.length));
  const first = listed.alerts[0];
  await glance.getByRole("link", { name: new RegExp(first.district.name) }).click();
  await expect(page.locator(`#alert-${first.district.pcode}`)).toBeInViewport();
});
