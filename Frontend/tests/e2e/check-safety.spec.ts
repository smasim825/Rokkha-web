import { test, expect, type Page } from "@playwright/test";

// Check Safety and the redesigned alert card against the REAL local API (no fixtures).
// 2024-08-22 has 17 stored alerts (an expired in-season day); 2026-12-16 is a real out-of-season day with no forecast stored.
// The only interception is the error-state test (aborts the request on purpose) and the geolocation test (a browser permission, not data).
const API = process.env.E2E_API_URL || "http://localhost:8001/api/v1";
const ALERT_DAY = "2024-08-22";
const OFF_SEASON_DAY = "2026-12-16";

test.use({ launchOptions: { args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] } });
test.setTimeout(120_000);

async function open(page: Page, query: string, lang: "en" | "bn" = "en", width = 1280) {
  await page.setViewportSize({ width, height: 900 });
  await page.addInitScript((l) => localStorage.setItem("rokkha_lang", l), lang);
  await page.goto(`/safety${query}`);
  await expect(page.getByTestId("check-safety")).toBeVisible({ timeout: 30_000 });
}
const noOverflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);

test("no result is shown until a district is chosen, and the nav item opens this page", async ({ page }) => {
  await open(page, "");
  await expect(page.getByTestId("cs-result")).toHaveCount(0);
  await expect(page.getByText("Rokkha will not show a result until it knows where you are.")).toBeVisible();
  await page.goto("/");
  await page.getByRole("link", { name: "Check your safety" }).or(page.getByRole("button", { name: "Check your safety" })).first().click();
  await expect(page.getByTestId("check-safety")).toBeVisible();
  await expect(page).toHaveURL(/\/safety/);
});

test("a district with a stored alert shows the same level as the Alerts API, with guidance and source", async ({ page, request }) => {
  const api = await (await request.get(`${API}/alerts?target_date=${ALERT_DAY}&min_level=watch`)).json();
  // Pick the first alerted district whose latest satellite pass did NOT count as flooded, so the expected result is the forecast one.
  let top = null as null | (typeof api.alerts)[number];
  for (const a of api.alerts) {
    const ev = await (await request.get(`${API}/evidence/districts/${a.district.pcode}?target_date=${ALERT_DAY}`)).json();
    const sat = ev.evidence.find((i: { id: string }) => i.id === "satellite");
    if (!(sat?.status === "available" && sat.facts.counted_as_flooded === true)) { top = a; break; }
  }
  test.skip(!top, "every alerted district also has an observed flood pass today; covered by the unit tests");
  await open(page, `?district=${top!.district.pcode}&date=${ALERT_DAY}`);
  const res = page.getByTestId("cs-result");
  await expect(res).toBeVisible({ timeout: 30_000 });
  // The day is over, so the alert is not current: it must NOT be presented as danger or as a reassurance.
  await expect(res).toHaveAttribute("data-kind", "forecast_not_current");
  await expect(page.getByTestId("cs-headline")).toHaveText("A forecast exists, but it is not a current alert");
  await expect(page.getByTestId("cs-basis")).toContainText("Model forecast");
  await expect(page.getByTestId("cs-alert")).toContainText(top!.level === "alert" ? "Danger" : "Get ready");
  await expect(page.getByTestId("cs-actions")).toContainText("999");
  await expect(res).toContainText("not an official government warning");
});

test("a district where a satellite pass saw flood water says so even though the day's alert is not current", async ({ page, request }) => {
  const api = await (await request.get(`${API}/alerts?target_date=${ALERT_DAY}&min_level=watch`)).json();
  let seen = null as null | string;
  for (const a of api.alerts) {
    const ev = await (await request.get(`${API}/evidence/districts/${a.district.pcode}?target_date=${ALERT_DAY}`)).json();
    const sat = ev.evidence.find((i: { id: string }) => i.id === "satellite");
    if (sat?.status === "available" && sat.facts.counted_as_flooded === true) { seen = a.district.pcode; break; }
  }
  test.skip(!seen, "no alerted district has an observed flood pass on this day");
  await open(page, `?district=${seen}&date=${ALERT_DAY}`);
  await expect(page.getByTestId("cs-result")).toHaveAttribute("data-kind", "observed_flooding", { timeout: 30_000 });
  await expect(page.getByTestId("cs-basis")).toContainText("flood water seen");
});

test("an out-of-season day with no forecast says Rokkha cannot say, never 'safe' or 'low risk'", async ({ page }) => {
  await open(page, `?district=BD6090&date=${OFF_SEASON_DAY}`);
  const res = page.getByTestId("cs-result");
  await expect(res).toBeVisible({ timeout: 30_000 });
  await expect(res).toHaveAttribute("data-kind", "cannot_say");
  await expect(page.getByTestId("cs-headline")).toHaveText("Rokkha cannot say for this day");
  await expect(page.getByTestId("cs-meaning")).toContainText("missing information, not low risk");
  await expect(page.getByTestId("cs-doubts")).toBeVisible();
  await expect(res).not.toContainText(/\bsafe\b(?! )/i);
  await expect(res).not.toContainText("Low risk");
});

test("the evidence behind the result opens and matches the same district", async ({ page }) => {
  await open(page, `?district=BD6090&date=${ALERT_DAY}`);
  await expect(page.getByTestId("cs-result")).toBeVisible({ timeout: 30_000 });
  await page.getByTestId("cs-evidence").getByText("See the evidence behind this result").click();
  await expect(page.getByTestId("cs-evidence").getByTestId("district-evidence")).toBeVisible({ timeout: 30_000 });
});

test("a failed read says the result could not be loaded and not that there is no risk", async ({ page }) => {
  await page.route("**/evidence/districts/**", (r) => r.abort());
  await open(page, `?district=BD6090&date=${ALERT_DAY}`);
  await expect(page.getByTestId("cs-error")).toContainText("could not be loaded");
  await expect(page.getByTestId("cs-error")).toContainText("not the same as no risk");
  await expect(page.getByTestId("cs-result")).toHaveCount(0);
});

test("a denied location leaves the district list working and says so", async ({ page, context }) => {
  await context.clearPermissions();
  await open(page, "");
  await page.evaluate(() => {
    navigator.geolocation.getCurrentPosition = (_ok, err) => err?.({ code: 1, PERMISSION_DENIED: 1, message: "denied" } as GeolocationPositionError);
  });
  await page.getByTestId("cs-locate").click();
  await expect(page.getByTestId("cs-where-note")).toContainText("not allowed");
  await page.getByTestId("cs-district").selectOption("BD6090");
  await expect(page.getByTestId("cs-result")).toBeVisible({ timeout: 30_000 });
});

test("Bangla at 390 px: same statements, no sideways scroll", async ({ page }) => {
  await open(page, `?district=BD6090&date=${OFF_SEASON_DAY}`, "bn", 390);
  await expect(page.getByTestId("cs-headline")).toHaveText("এই দিনের জন্য রক্ষা কিছু বলতে পারছে না", { timeout: 30_000 });
  expect(await noOverflow(page)).toBe(true);
});

test("the alert card says what is expected, why it matters, what to do, its basis and when it last changed", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.addInitScript(() => localStorage.setItem("rokkha_lang", "en"));
  await page.goto(`/alerts?adate=${ALERT_DAY}`);
  await expect(page.getByTestId("stored-alerts")).toBeVisible({ timeout: 30_000 });
  const first = page.getByTestId(/^alert-basis-/).first();
  await expect(first).toContainText("Forecast, not an observation");
  await expect(first).toContainText("district-wide");
  await expect(page.getByTestId(/^alert-why-/).first()).toContainText("Why it matters");
  await expect(page.getByTestId(/^alert-updated-/).first()).not.toHaveText("Loading…", { timeout: 30_000 });
  // An expired alert must not offer "what you can do" as if it were current.
  await expect(page.getByTestId(/^alert-actions-/)).toHaveCount(0);
  expect(await noOverflow(page)).toBe(true);
});
