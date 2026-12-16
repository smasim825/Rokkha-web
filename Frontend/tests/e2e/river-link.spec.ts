import { test, expect, type Page } from "@playwright/test";

// The district panel's river row against the REAL river-link assessment (GET /geospatial/river-links), with a real local account.
// Cox's Bazar is linked to a river point ~190 km away: it must say there is no verified local river. Sunamganj's point is inside it.
const API = process.env.E2E_API_URL || "http://localhost:8001/api/v1";
const ADMIN = { email: process.env.E2E_ADMIN_EMAIL, password: process.env.E2E_ADMIN_PASSWORD };

test.use({ launchOptions: { args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] } });
test.setTimeout(120_000);
test.skip(!ADMIN.email, "local test accounts not set up");

async function openDistrict(page: Page, token: string, lang: "en" | "bn", search: string, width = 1440) {
  await page.setViewportSize({ width, height: 900 });
  await page.addInitScript(([t, l]) => { localStorage.setItem("rokkha_token", t); localStorage.setItem("rokkha_lang", l); localStorage.removeItem("rk.cc.panels"); }, [token, lang]);
  await page.goto("/rescue");
  await page.getByRole("tab", { name: lang === "en" ? /^Districts/ : /জেলা/ }).click();
  await page.getByPlaceholder(lang === "en" ? "Find a district" : /জেলা/).fill(search);
  await page.getByRole("list", { name: lang === "en" ? "Districts" : /জেলা/ }).locator("button").first().click();
  const intel = page.getByTestId("district-intel");
  await expect(intel).toBeVisible({ timeout: 30_000 });
  return intel;
}

test("a district with a distant river point says there is no verified local river; a local one says so", async ({ page, request }) => {
  const login = await request.post(`${API}/auth/login`, { data: { email: ADMIN.email, password: ADMIN.password } });
  const token = (await login.json()).token as string;

  const far = await openDistrict(page, token, "en", "Cox");
  await expect(far.getByTestId("river-link-class")).toHaveText("No verified local river");
  await expect(far.getByTestId("river-link-note")).toContainText("No verified local river link available.");
  await expect(far.getByTestId("river-link-note")).toContainText(/19\d km/);
  await expect(far.getByText("Regional river flow vs its 30-day average")).toBeVisible();
  await expect(far.getByText("River flow vs its 30-day average", { exact: true })).toHaveCount(0);   // never presented as the district's own river

  await page.getByRole("button", { name: "Close district details" }).click();
  const near = await openDistrict(page, token, "en", "Sunamganj");
  await expect(near.getByTestId("river-link-class")).toHaveText("Local river");
  await expect(near.getByTestId("river-link-note")).toContainText("inside this district");
  await expect(near.getByTestId("river-link-note")).toContainText("not a gauge reading");
});

test("Bangla: the same statements, and no horizontal overflow", async ({ page, request }) => {
  const login = await request.post(`${API}/auth/login`, { data: { email: ADMIN.email, password: ADMIN.password } });
  const token = (await login.json()).token as string;
  const intel = await openDistrict(page, token, "bn", "Cox");
  await expect(intel.getByTestId("river-link-class")).toHaveText("যাচাই-করা স্থানীয় নদী নেই");
  await expect(intel.getByTestId("river-link-note")).toContainText("যাচাই-করা স্থানীয় নদী-সংযোগ নেই");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
});

for (const width of [1024, 1280]) {
  test(`no horizontal overflow at ${width}px, and the river note is fully visible`, async ({ page, request }) => {
    const login = await request.post(`${API}/auth/login`, { data: { email: ADMIN.email, password: ADMIN.password } });
    const token = (await login.json()).token as string;
    const intel = await openDistrict(page, token, "en", "Cox", width);
    const note = intel.getByTestId("river-link-note");
    await expect(note).toContainText("No verified local river link available.");
    const box = await note.boundingBox();
    const panel = await intel.boundingBox();
    expect(box!.x + box!.width).toBeLessThanOrEqual(panel!.x + panel!.width + 1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
  });
}
