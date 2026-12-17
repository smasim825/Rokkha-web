import { test, expect, type Page } from "@playwright/test";

// Milestone 03: the experiment without satellite persistence, shown on AI Performance → Limitations.
// It must read as experimental everywhere and must not change anything about the production model.

async function open(page: Page, lang: "en" | "bn") {
  await page.addInitScript((l) => {
    try {
      localStorage.setItem("rokkha_lang", l);
    } catch {}
  }, lang);
  await page.goto("/intelligence");
  await page.getByRole("tab", { name: lang === "en" ? "Limitations" : "সীমাবদ্ধতা" }).click();
  const panel = page.getByTestId("experimental-candidate");
  await expect(panel).toBeVisible({ timeout: 20_000 });
  return panel;
}

test("English: labelled experimental, with the decision, every table and the rules", async ({ page }) => {
  const panel = await open(page, "en");
  await expect(panel.getByTestId("experimental-badge")).toHaveText("Experimental: not used for forecasts or alerts");
  await expect(panel.getByRole("heading", { name: "Experiment: forecasting without satellite history" })).toBeVisible();
  await expect(panel.getByTestId("experimental-decision")).toContainText(/production model stays in use|proposal only/);
  for (const k of ["1_skill", "2_probability_quality", "3_operating_cost", "4_spatial"]) {
    await expect(panel.getByTestId(`criterion-${k}`)).toBeVisible();
  }
  for (const id of ["experimental-skill-table", "experimental-watch-table", "experimental-subset-table", "experimental-lodo-table"]) {
    await expect(panel.getByTestId(id)).toBeVisible();
  }
  // Five approaches, three periods; no cell left as "undefined" or "NaN".
  await expect(panel.getByTestId("experimental-skill-table").locator("tbody tr")).toHaveCount(5);
  await expect(panel).not.toContainText(/undefined|NaN/);
  // Public-service wording only.
  await expect(page.getByText(/reviewer|judge|hackathon/i)).toHaveCount(0);
});

test("Bangla: the badge and headings are translated", async ({ page }) => {
  const panel = await open(page, "bn");
  await expect(panel.getByTestId("experimental-badge")).toHaveText("পরীক্ষামূলক: পূর্বাভাস বা সতর্কতায় ব্যবহৃত নয়");
  await expect(panel.getByRole("heading", { name: "পরীক্ষা: স্যাটেলাইট-ইতিহাস ছাড়া পূর্বাভাস" })).toBeVisible();
  await expect(panel.getByTestId("experimental-skill-table")).toContainText("২০২২");
  await expect(panel).not.toContainText(/undefined|NaN/);
});

for (const width of [360, 390, 768, 1024, 1440]) {
  test(`no sideways scroll at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const panel = await open(page, "en");
    await panel.scrollIntoViewIfNeeded();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  });
}

test("keyboard: the technical details open with Enter", async ({ page }) => {
  const panel = await open(page, "en");
  const summary = panel.locator("details > summary");
  await summary.focus();
  await page.keyboard.press("Enter");
  await expect(panel.locator("details")).toHaveAttribute("open", "");
  await expect(panel.getByText("Rules file")).toBeVisible();
});

// Milestone 04: the lead-time research panel.
test("lead-time research: labelled research-only, decision, both tables, English and Bangla", async ({ page }) => {
  await open(page, "en");
  const panel = page.getByTestId("lead-time-research");
  await expect(panel.getByTestId("lead-time-badge")).toHaveText("Research only: not used for forecasts or alerts");
  await expect(panel.getByTestId("lead-time-decision")).toContainText(/nothing changes|nothing is shown or sent/);
  await expect(panel.getByTestId("lead-time-skill-table").locator("thead th")).toHaveCount(5);
  await expect(panel.getByTestId("lead-time-skill-table").locator("tbody tr")).toHaveCount(3);
  await expect(panel.getByTestId("lead-time-new-table").locator("tbody tr")).toHaveCount(3);
  await expect(panel).not.toContainText(/undefined|NaN/);
});

test("lead-time research in Bangla", async ({ page }) => {
  await open(page, "bn");
  const panel = page.getByTestId("lead-time-research");
  await expect(panel.getByTestId("lead-time-badge")).toHaveText("শুধু গবেষণা: পূর্বাভাস বা সতর্কতায় ব্যবহৃত নয়");
  await expect(panel.getByTestId("lead-time-skill-table")).toContainText("৩ দিন আগে");
  await expect(panel).not.toContainText(/undefined|NaN/);
});

// Milestone 05: archived rainfall forecasts. Research only; must never read as a success the numbers do not show.
test("forecast-rain research: labelled research-only, exploratory, every rule and table, English", async ({ page }) => {
  await open(page, "en");
  const panel = page.getByTestId("forecast-rain-research");
  await expect(panel.getByTestId("forecast-rain-badge")).toHaveText("Research only: not used for forecasts or alerts");
  await expect(panel.getByTestId("forecast-rain-exploratory")).toContainText("Exploratory");
  await expect(panel.getByTestId("forecast-rain-outcome")).toContainText(/Nothing changes|nothing is shown or sent/);
  for (const k of ["1_skill", "2_probability_quality", "3_operating_cost", "4_replication"]) {
    await expect(panel.getByTestId(`forecast-criterion-${k}`)).toBeVisible();
  }
  await expect(panel.getByTestId("forecast-rain-skill-table").locator("thead th")).toHaveCount(4);
  await expect(panel.getByTestId("forecast-rain-skill-table").locator("tbody tr")).toHaveCount(6);
  await expect(panel.getByTestId("forecast-rain-new-table").locator("tbody tr")).toHaveCount(5);
  await panel.locator("summary").click();
  await expect(panel.getByTestId("forecast-rain-quality-table").locator("tbody tr")).toHaveCount(6);
  await expect(panel.getByTestId("forecast-rain-limits")).toContainText("two seasons");
  await expect(panel).not.toContainText(/undefined|NaN|judge|hackathon|student/i);
});

test("forecast-rain research in Bangla", async ({ page }) => {
  await open(page, "bn");
  const panel = page.getByTestId("forecast-rain-research");
  await expect(panel.getByTestId("forecast-rain-badge")).toHaveText("শুধু গবেষণা: পূর্বাভাস বা সতর্কতায় ব্যবহৃত নয়");
  await expect(panel.getByTestId("forecast-rain-skill-table")).toContainText("৩ দিন");
  await expect(panel.getByTestId("forecast-rain-exploratory")).toContainText("অনুসন্ধানমূলক");
  await expect(panel).not.toContainText(/undefined|NaN/);
});

for (const width of [360, 390]) {
  test(`forecast-rain panel has no sideways scroll at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await open(page, "en");
    await page.getByTestId("forecast-rain-research").scrollIntoViewIfNeeded();
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  });
}

test("forecast-rain research: absent when the server has no study, honest when it is empty", async ({ page }) => {
  await page.route("**/predictions/model/review", async (route) => {
    const res = await route.fetch();
    const body = await res.json();
    body.forecast_rain_research = null;
    await route.fulfill({ response: res, json: body });
  });
  await open(page, "en");
  await expect(page.getByTestId("forecast-rain-research")).toHaveCount(0);
});

test("forecast-rain research shows an unavailable state, not an empty table", async ({ page }) => {
  await page.route("**/predictions/model/review", async (route) => {
    const res = await route.fetch();
    const body = await res.json();
    body.forecast_rain_research.leads = {};
    await route.fulfill({ response: res, json: body });
  });
  await open(page, "en");
  await expect(page.getByTestId("forecast-rain-unavailable")).toBeVisible();
  await expect(page.getByTestId("forecast-rain-skill-table")).toHaveCount(0);
});
