import { test, expect } from "@playwright/test";

// M07.6 F-09: the one-click demo moderator's numbers are the demo world's, and say so in both languages.
// A real moderator's numbers carry no such label. Uses the public one-click entry (no email, no password).
const API = process.env.E2E_API_URL || "http://localhost:8001/api/v1";

test.use({ launchOptions: { args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] } });
test.setTimeout(120_000);

for (const lang of ["en", "bn"] as const) {
  test(`demo moderator counts are labelled simulated (${lang})`, async ({ page, request }) => {
    const session = await request.post(`${API}/auth/demo`, { data: { role: "admin" } });
    expect(session.ok()).toBeTruthy();
    const token = (await session.json()).token as string;
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.addInitScript(([t, l]) => { localStorage.setItem("rokkha_token", t); localStorage.setItem("rokkha_lang", l); localStorage.removeItem("rk.cc.panels"); }, [token, lang]);
    await page.goto("/rescue");
    const label = page.getByTestId("demo-counts-label").first();
    await expect(label).toBeVisible({ timeout: 45_000 });
    await expect(label).toContainText(lang === "en" ? "Simulated demo data" : "সিমুলেটেড ডেমো তথ্য");
    const numbers = page.getByRole("region", { name: lang === "en" ? "Simulated demo numbers" : "সিমুলেটেড ডেমো সংখ্যা" }).first();
    await expect(numbers).toBeAttached();
    await expect(page.getByRole("heading", { level: 1, name: lang === "en" ? "Rescue panel" : "উদ্ধার প্যানেল" })).toBeAttached();
  });
}

test("a real moderator's numbers are not labelled as demo", async ({ page, request }) => {
  test.skip(!process.env.E2E_ADMIN_EMAIL, "local admin account not set up");
  const login = await request.post(`${API}/auth/login`, { data: { email: process.env.E2E_ADMIN_EMAIL, password: process.env.E2E_ADMIN_PASSWORD } });
  const token = (await login.json()).token as string;
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(([t]) => { localStorage.setItem("rokkha_token", t); localStorage.setItem("rokkha_lang", "en"); localStorage.removeItem("rk.cc.panels"); }, [token]);
  await page.goto("/rescue");
  await expect(page.getByRole("region", { name: "Live numbers" }).first()).toBeAttached({ timeout: 45_000 });
  await expect(page.getByTestId("demo-counts-label")).toHaveCount(0);
});

// M08: the one-click demo rescuer is told what it can do, and that real requests are anonymous and out of reach.
test("demo rescuer sees what it can do and cannot act on a real request", async ({ page, request }) => {
  const session = await request.post(`${API}/auth/demo`, { data: { role: "rescuer" } });
  expect(session.ok()).toBeTruthy();
  const token = (await session.json()).token as string;
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.addInitScript(([t]) => { localStorage.setItem("rokkha_token", t); localStorage.setItem("rokkha_lang", "en"); }, [token]);
  await page.goto("/rescue");
  const note = page.getByTestId("demo-rescuer-note");
  await expect(note).toBeVisible({ timeout: 45_000 });
  await expect(note).toContainText("Demo rescue team: simulated scenario");
  await expect(note).toContainText("anonymous pins");
  await expect(page.getByRole("region", { name: "My team" })).toBeVisible();
  // The boundary itself (also covered by the backend suite): accepting any real request is refused.
  const refused = await request.post(`${API}/sos/000000000000000000000000/accept`, { headers: { Authorization: `Bearer ${token}` } });
  expect(refused.status()).toBe(403);
});
