import { test, expect, type Page } from "@playwright/test";

// The Geography tab (Intelligence) and the per-district geography block, against the REAL local API (no fixtures).
// The only interception is the error-state test, which aborts the request on purpose.
const API = process.env.E2E_API_URL || "http://localhost:8001/api/v1";

test.use({ launchOptions: { args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] } });
test.setTimeout(120_000);

async function open(page: Page, lang: "en" | "bn" = "en", width = 1440) {
  await page.setViewportSize({ width, height: 900 });
  await page.addInitScript((l) => localStorage.setItem("rokkha_lang", l), lang);
  await page.goto("/intelligence");
  await page.getByRole("tab", { name: lang === "en" ? "Geography" : "ভূগোল" }).click();
}
const noOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);

test("the Geography tab lists all 64 districts with counts that match the API", async ({ page, request }) => {
  const api = await (await request.get(`${API}/geospatial/spatial-evidence`)).json();
  await open(page);
  await expect(page.getByTestId("geography")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("geo-list").locator("li")).toHaveCount(64);
  for (const [cls, n] of Object.entries(api.river.counts_current as Record<string, number>)) {
    await expect(page.getByTestId(`geo-count-${cls}`)).toHaveText(String(n));
  }
  await expect(page.getByTestId("geo-gauge")).toContainText("none is linked yet");
  await expect(page.getByTestId("geo-kinds")).toContainText("Modelled river flow");
  expect(await noOverflow(page)).toBe(true);
});

test("filtering by river link and searching narrow the list; a district with no match says so", async ({ page }) => {
  await open(page);
  await expect(page.getByTestId("geo-list")).toBeVisible({ timeout: 30_000 });
  await page.getByTestId("geo-class").selectOption("verified_local");
  await expect(page.getByTestId("geo-count")).toContainText("6 of 64");
  await page.getByTestId("geo-class").selectOption("all");
  await page.getByTestId("geo-search").fill("Cox");
  await expect(page.getByTestId("geo-list").locator("li")).toHaveCount(1);
  await page.getByTestId("geo-search").fill("zzzz");
  await expect(page.getByTestId("geo-empty")).toContainText("No district matches.");
});

test("opening a district shows river, gauge (unavailable, with why), one rain cell, and static ground facts", async ({ page }) => {
  await open(page);
  await page.getByTestId("geo-search").fill("Sunamganj");
  await page.getByTestId("geo-list").locator("button").first().click();
  const f = page.getByTestId("spatial-facts");
  await expect(f).toBeVisible({ timeout: 30_000 });
  await expect(f.getByTestId("spatial-river-class")).toHaveText("Local river");
  await expect(f.getByTestId("spatial-river")).toContainText("Modelled river flow (GloFAS), not a gauge reading.");
  await expect(f.getByTestId("spatial-gauge-status")).toHaveText("No gauge is linked to this district.");
  await expect(f.getByTestId("spatial-gauge")).toContainText("does not guess");
  await expect(f.getByTestId("spatial-rain-coverage")).toContainText("one grid cell");
  await expect(f.getByTestId("spatial-rain-coverage")).toContainText("of the district");
  await expect(f.getByTestId("spatial-river-review")).toBeVisible();
  await expect(f.getByTestId("spatial-terrain-static")).toContainText("not whether it is flooding today");
  await expect(f.getByTestId("spatial-terrain")).toContainText("Typical height");
  await expect(f.getByTestId("spatial-terrain")).toContainText("unknown, not dry");
});

test("the ground evidence is shown as research on past floods, with a score for each set of facts", async ({ page }) => {
  await open(page);
  const t = page.getByTestId("geo-terrain-evidence");
  await expect(t).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("geo-terrain-sets").locator("li")).toHaveCount(5);
  await expect(t).toContainText("changes no forecast, alert or model input");
});

test("a district whose river point is far away is never described as local, and an advisory alternative is labelled advisory", async ({ page }) => {
  await open(page);
  await page.getByTestId("geo-search").fill("Chandpur");
  await page.getByTestId("geo-list").locator("button").first().click();
  const r = page.getByTestId("spatial-river");
  await expect(r).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("spatial-river-class")).not.toHaveText("Local river");
  await expect(page.getByTestId("spatial-river-alt")).toContainText("Advisory only");
  await expect(page.getByTestId("spatial-river-alt")).toContainText("The forecast does not use it");
});

test("Bangla: same statements, no horizontal overflow at 390 px", async ({ page }) => {
  await open(page, "bn", 390);
  await expect(page.getByTestId("geo-list")).toBeVisible({ timeout: 30_000 });
  await page.getByTestId("geo-search").fill("সুনামগঞ্জ");
  const rows = page.getByTestId("geo-list").locator("button");
  if (await rows.count() === 0) await page.getByTestId("geo-search").fill("");
  await rows.first().click();
  await expect(page.getByTestId("spatial-gauge-status")).toHaveText("এই জেলার সঙ্গে কোনো গেজ যুক্ত নেই।");
  expect(await noOverflow(page)).toBe(true);
});

test("a failed read says it could not load, never 'no data', and offers a retry", async ({ page }) => {
  await page.route("**/geospatial/spatial-evidence", (r) => r.abort());
  await open(page);
  await expect(page.getByTestId("geo-error")).toContainText("could not be loaded");
  await expect(page.getByTestId("geo-error")).toContainText("not the same as no evidence");
  await expect(page.getByTestId("geo-error").getByRole("button", { name: "Try again" })).toBeVisible();
  await expect(page.getByTestId("geo-list")).toHaveCount(0);
});

test("the alert evidence panel carries the same geography block", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => localStorage.setItem("rokkha_lang", "en"));
  await page.goto("/alerts?adate=2024-08-22");
  await expect(page.getByTestId("stored-alerts")).toBeVisible({ timeout: 30_000 });
  await page.getByText("Evidence behind this alert").first().click();
  const g = page.getByTestId("evidence-geography").first();
  await expect(g.getByTestId("spatial-gauge-status")).toBeVisible({ timeout: 30_000 });
  await expect(g.getByTestId("spatial-river")).toBeVisible();
});
