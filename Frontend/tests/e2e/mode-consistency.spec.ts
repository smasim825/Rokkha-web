import { test, expect, type Page } from "@playwright/test";

// M07.6 F-03: one information mode, said the same way on every page, and simulated levels never reach a
// real-world safety answer. Runs against the REAL local API: the mode comes from /scenario, no fixtures.
const API = process.env.E2E_API_URL || "http://localhost:8001/api/v1";

test.use({ launchOptions: { args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] } });
test.setTimeout(120_000);

async function scenario(page: Page) {
  const res = await page.request.get(`${API}/scenario`);
  expect(res.ok()).toBeTruthy();
  return (await res.json()) as { mode: string; simulated: boolean; today: string };
}

async function open(page: Page, path: string, lang: "en" | "bn" = "en") {
  await page.addInitScript((l) => localStorage.setItem("rokkha_lang", l), lang);
  await page.goto(path);
}

const PAGES: { path: string; scope: string }[] = [
  { path: "/", scope: "simulated" },
  { path: "/map", scope: "split" },
  { path: "/map?layer=forecast", scope: "simulated" },
  { path: "/alerts", scope: "split" },
  { path: "/safety", scope: "real" },
  { path: "/rescue", scope: "rescue" },
];

test("every page shows the same mode and says what it shows, and a reload keeps it", async ({ page }) => {
  const s = await scenario(page);
  test.skip(!s.simulated, "The local server is in live mode: the strip is (correctly) hidden.");
  for (const { path, scope } of PAGES) {
    await open(page, path);
    const bar = page.getByTestId("mode-bar");
    await expect(bar, path).toBeVisible({ timeout: 30_000 });
    await expect(bar).toHaveAttribute("data-mode", "simulated");
    await expect(bar).toHaveAttribute("data-scope", scope);
    await expect(bar).toContainText("Demonstration mode");
    await page.reload();
    await expect(page.getByTestId("mode-bar")).toHaveAttribute("data-mode", "simulated", { timeout: 30_000 });
  }
});

test("Bangla says the same thing", async ({ page }) => {
  const s = await scenario(page);
  test.skip(!s.simulated, "live mode");
  await open(page, "/safety", "bn");
  const bar = page.getByTestId("mode-bar");
  await expect(bar).toContainText("প্রদর্শন মোড", { timeout: 30_000 });
  await expect(page.getByTestId("mode-bar-page")).toContainText("শুধু আসল তথ্য");
  await open(page, "/map?layer=forecast", "bn");
  await expect(page.getByTestId("mode-bar-page")).toContainText("আসল সতর্কতা নয়", { timeout: 30_000 });
});

test("Alerts opens on the labelled simulated week in demonstration mode, with real forecasts on their own tab", async ({ page }) => {
  const s = await scenario(page);
  test.skip(!s.simulated, "live mode");
  await open(page, "/alerts");
  await expect(page.getByTestId("alerts-week")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("Simulated scenario for demonstration").first()).toBeVisible();
  await page.getByRole("tab", { name: "Real forecasts" }).click();
  await expect(page.getByRole("tab", { name: "Simulated scenario" }).or(page.getByRole("button", { name: "Simulated scenario" })).first()).toBeVisible({ timeout: 30_000 });
  // The real tab never shows a simulated alert: either real stored alerts or an explicit "none stored".
  await expect(page.getByText("Nothing here is simulated.").or(page.getByText(/No forecast is stored/)).first()).toBeVisible({ timeout: 30_000 });
});

test("a simulated Danger district gets a real answer from Check your safety, never the simulated level", async ({ page }) => {
  const s = await scenario(page);
  test.skip(!s.simulated, "live mode");
  const day = await (await page.request.get(`${API}/scenario/day?day=${s.today}`)).json();
  const danger = (day.predictions as { pcode: string; level: string }[]).find((p) => p.level === "danger");
  test.skip(!danger, "no simulated Danger district today");
  const evidence = await (await page.request.get(`${API}/evidence/districts/${danger!.pcode}?target_date=${s.today}`)).json();
  const realActive = evidence?.alert?.lifecycle === "active" || evidence?.alert?.status === "active";

  await open(page, `/safety?district=${danger!.pcode}&date=${s.today}`);
  const result = page.getByTestId("cs-result");
  await expect(result).toBeVisible({ timeout: 30_000 });
  if (!realActive) expect(["danger", "get_ready"]).not.toContain(await result.getAttribute("data-kind"));
});

test("the map's area card calls a simulated level simulated and links to the real check", async ({ page }) => {
  const s = await scenario(page);
  test.skip(!s.simulated, "live mode");
  const day = await (await page.request.get(`${API}/scenario/day?day=${s.today}`)).json();
  const danger = (day.predictions as { pcode: string; name: string; level: string }[]).find((p) => p.level === "danger")!;
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, "/map?layer=forecast");
  // Choose the district the way a visitor does: the map's search box.
  const search = page.getByRole("combobox").first();
  await expect(search).toBeVisible({ timeout: 45_000 });
  await search.fill(danger.name);
  await page.locator("#rk-map-search-list [role=option] button").first().click();
  const card = page.getByTestId("map-safety-simulated").first();
  await expect(card).toBeVisible({ timeout: 45_000 });
  await expect(card).toContainText("not a real warning");
  await expect(card.getByRole("link", { name: "Check real information for this district" })).toHaveAttribute("href", `/safety?district=${danger.pcode}`);
  await expect(page.getByText("Be ready to move to a shelter. Follow local official advice.")).toHaveCount(0);
});
