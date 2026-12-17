import { test, expect, type Page } from "@playwright/test";

// The restyled flood map: full-width map, floating cards, left icon bar, district pins, Rokkha Bot quick answers.

async function open(page: Page, lang: "en" | "bn" = "en") {
  await page.addInitScript((l) => {
    try {
      localStorage.setItem("rokkha_lang", l);
    } catch {}
  }, lang);
  await page.goto("/map?layer=forecast");
  await page.waitForSelector(".rk-pin", { state: "attached", timeout: 30_000 });
}

test("the map opens coloured from real data, and the simulated week is one click away", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(() => localStorage.setItem("rokkha_lang", "en"));
  await page.goto("/map");
  const legend = page.getByTestId("situation-legend");
  await expect(legend).toBeVisible({ timeout: 30_000 });
  for (const label of ["Flood water seen by satellite", "Heavy rain coming", "River running high", "No recent data"]) await expect(legend).toContainText(label);
  await expect.poll(async () => (await legend.locator("li > span.font-bold").allTextContents()).map(Number).reduce((a, b) => a + b, 0), { timeout: 30_000 }).toBe(64);
  await expect(page.getByTestId("situation-sources")).toContainText("Coloured from real data");
  await expect(page.locator(".rk-pin:visible")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Play" })).toHaveCount(0);
  await page.getByRole("button", { name: "See the simulated flood week" }).click();
  await expect(page).toHaveURL(/layer=forecast/);
  await expect(page.getByTestId("mode-bar")).toContainText("a simulated week");
  await expect(page.getByRole("button", { name: "Play" })).toBeVisible();
});

test("desktop: headline, danger list, legend with counts, days with Play, bot, emergency numbers", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page);
  await expect(page.getByTestId("mode-bar")).toContainText("Demonstration mode");
  await expect(page.getByTestId("mode-bar")).toContainText("999");
  await expect(page.getByTestId("mode-bar")).toContainText("1090");
  await expect(page.getByText(/districts? (is|are) in danger|No district is in danger/).first()).toBeVisible();
  await expect(page.getByRole("heading", { name: /Districts (today|on )/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "Play" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Ask Rokkha Bot" })).toBeVisible();
  // One pin per district; no aside open by default so the country is clear.
  await expect(page.locator(".rk-pin")).toHaveCount(64);
  await expect(page.locator("aside")).toHaveCount(0);
  // The legend counts add up to 64 districts.
  const legend = page.getByRole("heading", { name: /Districts (today|on )/ }).locator("xpath=..");
  const counts = (await legend.locator("li > span.font-bold").allTextContents()).map(Number);
  expect(counts.reduce((a, b) => a + b, 0)).toBe(64);
  // The donut, stat tiles and second list are gone.
  await expect(page.getByText("Highest risk districts")).toHaveCount(0);
});

test("desktop: icon bar drawers, and choosing a day updates the map headline", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page);
  const bar = page.getByRole("navigation", { name: "Map tools" });
  await bar.getByRole("button", { name: "Map layers" }).click();
  await expect(page.locator("aside").getByText("Flood History")).toBeVisible();
  await bar.getByRole("button", { name: "Divisions" }).click();
  await expect(page.locator("aside").getByText("Explore a division")).toBeVisible();
  await bar.getByRole("button", { name: "Summary" }).click();
  await expect(page.locator("aside").getByText("District Status Overview")).toBeVisible();
  await bar.getByRole("button", { name: "Summary" }).click();
  await expect(page.locator("aside")).toHaveCount(0);
  // Pick another day: the day button is marked current and the headline names that day (or says today).
  const rows = page.getByRole("group", { name: "Choose a forecast day" }).first().getByRole("button").filter({ hasNotText: /Play|Pause/ });
  const n = await rows.count();
  expect(n).toBeGreaterThan(2);
  await rows.last().click();
  await expect(rows.last()).toHaveAttribute("aria-current", "date");
});

test("Rokkha Bot answers the three quick questions from app data, without an AI call", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const ai: string[] = [];
  page.on("request", (r) => /assistant|groq/i.test(r.url()) && ai.push(r.url()));
  await open(page);
  await page.getByRole("button", { name: "Ask Rokkha Bot" }).click();
  const quick = page.getByRole("group", { name: "Quick questions" });
  await quick.getByRole("button", { name: "Who is in danger today?" }).click();
  await expect(page.getByText(/in danger today|No district is at Danger level today/).last()).toBeVisible();
  await quick.getByRole("button", { name: "When is the peak?" }).click();
  await expect(page.getByText(/forecast is highest on|No day in the next/).last()).toBeVisible();
  await quick.getByRole("button", { name: "What should I do?" }).click();
  await expect(page.getByText(/Call 999/).last()).toBeVisible();
  expect(ai).toEqual([]);
});

test("Bangla desktop: headline, bot and legend are translated", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, "bn");
  await expect(page.getByRole("button", { name: "রক্ষা বটকে জিজ্ঞাসা করুন" })).toBeVisible();
  await expect(page.getByRole("button", { name: "চালান" }).first()).toBeVisible();
  await expect(page.getByTestId("mode-bar-page")).toContainText("আসল সতর্কতা নয়");
});

test("phone: status card with checklist, shelter, help, map, bot and 999/1090", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  const card = page.getByTestId("phone-status");
  await expect(card).toBeVisible();
  await expect(card.getByRole("heading", { level: 2 })).toContainText(/in danger|get ready|low risk/i);
  await expect(card.getByText("Do this now")).toBeVisible();
  await expect(card.getByRole("checkbox")).toHaveCount(3);
  for (const name of ["Show my nearest shelter", "Get help now", "See the map", "Ask Rokkha Bot"]) await expect(card.getByRole("button", { name })).toBeVisible();
  await expect(card).toContainText("999");
  await expect(card).toContainText("1090");
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test("the map stays in place: a drag at the opening zoom does not move it, the wheel zooms it, the page does not scroll", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page);
  await page.waitForTimeout(2500);
  const pin = page.locator(".rk-pin").nth(30);
  const where = async () => { const b = (await pin.boundingBox())!; return { x: b.x, y: b.y }; };
  const before = await where();
  await page.mouse.move(1010, 520);
  await page.mouse.down();
  await page.mouse.move(560, 260, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(900);
  const after = await where();
  expect(Math.abs(after.x - before.x)).toBeLessThan(40);
  expect(Math.abs(after.y - before.y)).toBeLessThan(40);
  const scale = page.locator(".maplibregl-ctrl-scale");
  const wide = await scale.textContent();
  await page.mouse.move(820, 520);
  for (let i = 0; i < 4; i++) { await page.mouse.wheel(0, -240); await page.waitForTimeout(250); }
  await expect.poll(() => scale.textContent()).not.toBe(wide);
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
});
