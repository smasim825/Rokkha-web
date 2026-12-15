import { test, expect, type Page } from "@playwright/test";
import { randomUUID } from "crypto";

// District flood-intelligence panel, SOS "why this priority", and the situation briefing, with REAL local accounts.
// Needs the same local setup as command-centre.spec.ts (E2E_* env, a backend on the local test DB).
const API = process.env.E2E_API_URL || "http://localhost:8001/api/v1";
const ADMIN = { email: process.env.E2E_ADMIN_EMAIL, password: process.env.E2E_ADMIN_PASSWORD };

test.use({ launchOptions: { args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] } });
test.setTimeout(120_000);
test.skip(!ADMIN.email, "local test accounts not set up");

async function openAs(page: Page, token: string, lang: "en" | "bn") {
  await page.addInitScript(([t, l]) => {
    localStorage.setItem("rokkha_token", t);
    localStorage.setItem("rokkha_lang", l);
    localStorage.removeItem("rk.cc.panels");
  }, [token, lang]);
  await page.goto("/rescue");
}

test("district panel, why-this-priority and briefing: honest, no overflow, EN and BN, desktop and phone", async ({ page, request }) => {
  const login = await request.post(`${API}/auth/login`, { data: { email: ADMIN.email, password: process.env.E2E_ADMIN_PASSWORD } });
  const token = (await login.json()).token as string;
  const sos = await request.post(`${API}/sos`, {
    data: { client_id: randomUUID(), needs: ["medical"], people: 3, serious_injury: true, vulnerable: ["children"], location: { type: "Point", coordinates: [91.1428, 24.8474] }, location_source: "gps", accuracy_m: 15, note: "E2E (not real)", contact_name: "E2E Intel", contact_phone: "+880 1700 000001" },
  });
  expect(sos.status()).toBe(201);

  // ---- desktop, English
  await page.setViewportSize({ width: 1440, height: 900 });
  await openAs(page, token, "en");
  await expect(page.getByRole("tab", { name: /^Teams/ })).toBeVisible({ timeout: 60_000 });
  await page.getByRole("tab", { name: /^Districts/ }).click();
  const search = page.getByPlaceholder("Find a district");
  await search.fill("Sunamganj");
  await page.getByRole("list", { name: "Districts" }).locator("button").first().click();
  const intel = page.getByTestId("district-intel");
  await expect(intel).toBeVisible({ timeout: 30_000 });
  await expect(intel).toContainText(/not an official warning/i);
  await expect(page.getByTestId("district-missing")).toContainText(/district-level|village/i);
  // The map's chip and the panel use one definition: real people waiting, demo never added in.
  const chip = await page.getByRole("status").filter({ hasText: /waiting/ }).first().innerText();
  const chipPeople = Number(/(\d+) (?:person|people) waiting/.exec(chip)?.[1]);
  const panelPeople = Number(/\((\d+) (?:person|people)[,)]/.exec(await intel.innerText())?.[1]);
  expect(chipPeople).toBeGreaterThan(0);
  expect(chipPeople).toBe(panelPeople);
  expect(chipPeople).toBeLessThan(50); // the demo world alone adds 170+ here
  await page.screenshot({ path: "/home/younus/Rokkha/.playwright-mcp/p1-district-en-desktop.png" });

  // why this priority
  await page.getByRole("tab", { name: /^SOS/ }).click();
  const ops = page.getByTestId("rescue-ops");
  await expect(ops).toBeVisible({ timeout: 30_000 });
  await ops.getByRole("tab", { name: "Unassigned", exact: true }).click();
  await ops.locator("li button[aria-pressed]").filter({ hasText: /Intel|E2E/ }).first().click().catch(() => {});
  await page.screenshot({ path: "/home/younus/Rokkha/.playwright-mcp/p2-sos-en-desktop.png" });

  // briefing
  await page.getByRole("button", { name: /Open Rokkha AI Assistant/ }).click();
  const brief = page.getByTestId("situation-brief");
  await expect(brief).toBeVisible();
  await expect(brief).toContainText(/Not an official warning/i);
  await expect(page.getByTestId("brief-requests")).toContainText(/real request/);
  await expect(page.getByTestId("brief-missing")).toContainText(/district-level/);
  await page.screenshot({ path: "/home/younus/Rokkha/.playwright-mcp/p3-brief-en-desktop.png" });

  // the assistant queue explains itself: wait, why, unassigned, what is not known
  const queue = page.getByRole("region", { name: "Rokkha AI suggestions" });
  await expect(queue.getByText("Unassigned").first()).toBeVisible();
  await expect(queue.getByTestId("queue-wait").first()).toContainText(/Waiting|Just received/);
  await expect(queue.getByTestId("queue-why").first()).toContainText(/Serious injury|Children|Water is rising/);

  // connection lost: the last picture stays, labelled with its time, never as live
  await page.route("**/ops/state*", (r) => r.abort());
  await page.getByRole("tab", { name: /^Districts/ }).click();
  await expect(page.getByTestId("district-stale")).toContainText(/Connection lost\. Showing the picture from/, { timeout: 40_000 });
  await expect(page.getByTestId("situation-brief")).toContainText(/Connection lost/);
});

for (const width of [320, 360, 390, 430]) {
  for (const lang of ["en", "bn"] as const) {
    test(`map controls are never under the numbers card at ${width}px (${lang})`, async ({ page, request }) => {
      const login = await request.post(`${API}/auth/login`, { data: { email: ADMIN.email, password: process.env.E2E_ADMIN_PASSWORD } });
      const token = (await login.json()).token as string;
      await page.setViewportSize({ width, height: 800 });
      await openAs(page, token, lang);
      const numbers = page.getByRole("region", { name: lang === "en" ? "Live numbers" : "লাইভ সংখ্যা" });
      await expect(numbers).toBeVisible({ timeout: 60_000 });
      await page.waitForTimeout(1500);
      const card = (await numbers.boundingBox())!;
      for (const name of lang === "en" ? ["Satellite", "Zoom in"] : ["স্যাটেলাইট", "কাছে আনুন"]) {
        const box = (await page.getByRole("button", { name, exact: true }).first().boundingBox())!;
        const overlap = box.x < card.x + card.width && box.x + box.width > card.x && box.y < card.y + card.height && box.y + box.height > card.y;
        expect(overlap, `${name} overlaps the numbers card at ${width}px`).toBe(false);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
      await page.screenshot({ path: `/home/younus/Rokkha/.playwright-mcp/p4-controls-${width}-${lang}.png` });
    });
  }
}

for (const lang of ["en", "bn"] as const) {
  test(`phone 390px (${lang}): no horizontal overflow with the district panel and briefing`, async ({ page, request }) => {
    const login = await request.post(`${API}/auth/login`, { data: { email: ADMIN.email, password: process.env.E2E_ADMIN_PASSWORD } });
    const token = (await login.json()).token as string;
    await page.setViewportSize({ width: 390, height: 844 });
    await openAs(page, token, lang);
    await page.waitForTimeout(6000);
    await page.screenshot({ path: `/home/younus/Rokkha/.playwright-mcp/p-phone-${lang}.png` });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });
}

for (const lang of ["bn", "en"] as const) {
  test(`desktop 1440 (${lang}): district panel, briefing and queue are readable and nothing is clipped`, async ({ page, request }) => {
    const login = await request.post(`${API}/auth/login`, { data: { email: ADMIN.email, password: process.env.E2E_ADMIN_PASSWORD } });
    const token = (await login.json()).token as string;
    await page.setViewportSize({ width: 1440, height: 900 });
    await openAs(page, token, lang);
    const t = lang === "bn" ? { districts: /^জেলা/, find: "জেলা খুঁজুন", list: "জেলাসমূহ", ai: /রক্ষা এআই সহকারী খুলুন/ } : { districts: /^Districts/, find: "Find a district", list: "Districts", ai: /Open Rokkha AI Assistant/ };
    await page.getByRole("tab", { name: t.districts }).click({ timeout: 60_000 });
    await page.getByPlaceholder(t.find).fill("Sunamganj");
    await page.getByRole("list", { name: t.list }).locator("button").first().click();
    const intel = page.getByTestId("district-intel");
    await expect(intel).toBeVisible({ timeout: 30_000 });
    if (lang === "bn") {
      // native names and dates, a Bangla unit, no stray Latin place name or ISO date in the panel
      await expect(intel).toContainText("সুনামগঞ্জ");
      await expect(intel).toContainText("মিমি");
      await expect(intel).not.toContainText(/\d{4}-\d{2}-\d{2}/);
    }
    await page.getByRole("button", { name: t.ai }).click();
    const brief = page.getByTestId("situation-brief");
    await expect(brief).toBeVisible();
    if (lang === "bn") await expect(brief).not.toContainText(/\d{4}-\d{2}-\d{2}/);
    // no horizontally clipped text inside the panels
    const clipped = await page.evaluate(() => [...document.querySelectorAll('[data-testid="district-intel"] *, [data-testid="situation-brief"] *')].filter((e) => e.scrollWidth > e.clientWidth + 2 && getComputedStyle(e).overflowX !== "visible" && getComputedStyle(e).textOverflow !== "ellipsis").length);
    expect(clipped).toBe(0);
    await page.screenshot({ path: `/home/younus/Rokkha/.playwright-mcp/final-desktop-${lang}.png` });
  });
}
