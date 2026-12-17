import { test, expect, type Page } from "@playwright/test";

// Official FFWC levels and DDM shelter records in the UI. The backend answers are intercepted so the honesty rules
// (stale is said, missing is not zero, under construction is flagged) are checked whatever the sources say today.
const levels = {
  status: "stale", table_date: "2026-12-13", fetched_at: new Date().toISOString(), served_from_cache: false, forecast_status: "not_published",
  counts: { stations: 2, with_reading: 1, with_forecast: 0 },
  stations: [
    { station: "Bahadurabad", river: "Jamuna", basin: "Brahmaputra Basin", danger_level_m: 19.05, latest: { date: "2026-12-13", level_m: 12.65 }, below_danger_m: 6.4, reading_status: "stale", forecast: [] },
    { station: "Aricha", river: "Jamuna", basin: "Brahmaputra Basin", danger_level_m: 8.95, latest: null, below_danger_m: null, reading_status: "missing", forecast: [] },
  ],
};
const shelters = {
  status: "ok", source_url: "https://aware.ddm.gov.bd/service/shelter_info", fetched_at: new Date().toISOString(), served_from_cache: false, total: 1860,
  shelters: [{ record_id: "1", name: "পরীক্ষা আশ্রয়কেন্দ্র", category: "flood_shelter", lat: 24.9, lng: 91.4, district: "Sunamganj", upazila: "Chhatak", covering_people: 400, recorded_status: "Useable", under_construction: true, shared_location: true, distance_km: 2.7 }],
};

const english = (page: Page) => page.addInitScript(() => localStorage.setItem("rokkha_lang", "en"));

test("river levels say when they are not live and link no forecast that was not published", async ({ page }) => {
  await english(page);
  await page.route("**/hydro/ffwc/levels", (r) => r.fulfill({ json: levels }));
  await page.goto("/hydro?section=rivers");
  await page.getByRole("button", { name: /FFWC|gauge/i }).first().click();
  const box = page.getByTestId("ffwc-levels");
  await expect(box).toContainText("Not live: FFWC last updated its table on 13 Dec", { timeout: 60_000 });
  await expect(box).toContainText("not publishing station forecasts");
  await box.getByRole("button", { name: /stations with a reading/ }).click();
  await expect(box).toContainText("12.65 m");
  await expect(box).not.toContainText("Aricha");
});

test("river levels that cannot be loaded do not read as low water", async ({ page }) => {
  await english(page);
  await page.route("**/hydro/ffwc/levels", (r) => r.fulfill({ status: 503, body: "" }));
  await page.goto("/hydro?section=rivers");
  await page.getByRole("button", { name: /FFWC|gauge/i }).first().click();
  await expect(page.getByTestId("ffwc-levels")).toContainText("This does not mean rivers are low", { timeout: 60_000 });
});

test("a government shelter record keeps its Bangla name and its warnings", async ({ page }) => {
  await english(page);
  await page.route("**/geospatial/shelters/official?**", (r) => r.fulfill({ json: shelters }));
  await page.goto("/shelters");
  const card = page.getByTestId("official-shelter");
  await expect(card).toContainText("পরীক্ষা আশ্রয়কেন্দ্র", { timeout: 60_000 });
  await expect(card).toContainText("under construction");
  await expect(card).toContainText("may be approximate");
  await expect(page.getByTestId("official-shelters")).toContainText("does not know if a shelter is open now");
});

test("shelters live under More, not in the top-level navigation", async ({ page }) => {
  await english(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/about");
  const header = page.locator("header");
  await expect(header.getByRole("button", { name: /More/ }).first()).toBeVisible({ timeout: 60_000 });
  await expect(header.getByRole("button", { name: "Shelters", exact: true })).toHaveCount(0);
  await header.getByRole("button", { name: /More/ }).first().click();
  await expect(page.getByText("Government shelter records and nearby places")).toBeVisible();
});
