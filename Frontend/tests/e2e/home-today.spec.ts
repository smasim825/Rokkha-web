import { test, expect, type Page } from "@playwright/test";

// The homepage leads with the real stored forecast, never the simulated week. /alerts is mocked so every state
// is deterministic; the clock is pinned so the season and "today" do not depend on when the test runs.

const alert = (level: "watch" | "alert", publishable = true) => ({ level, lifecycle: { publishable } });
type Answer = { status: number; alerts?: object[] };

async function open(page: Page, now: string, days: Record<string, Answer>) {
  await page.clock.setFixedTime(new Date(now));
  await page.addInitScript(() => localStorage.setItem("rokkha_lang", "en"));
  await page.route("**/api/v1/alerts?**", (route) => {
    const day = new URL(route.request().url()).searchParams.get("target_date")!;
    const a = days[day] ?? { status: 404 };
    return route.fulfill({
      status: a.status,
      headers: { "access-control-allow-origin": "*" },
      json: a.status === 200 ? { target_date: day, alerts: a.alerts ?? [], districts_predicted: 56 } : { detail: "x" },
    });
  });
  await page.goto("/");
  return page.getByTestId("home-today");
}

test("outside flood season: says there are no alerts and why", async ({ page }) => {
  const card = await open(page, "2026-12-18T06:00:00Z", { "2026-12-18": { status: 200 } });
  await expect(card).toContainText("No flood alerts today");
  await expect(card).toContainText("outside flood season");
  await expect(card).not.toContainText("districts in Danger");
});

test("in season: shows the real, publishable counts only", async ({ page }) => {
  const card = await open(page, "2026-07-14T06:00:00Z", {
    "2026-07-14": { status: 200, alerts: [alert("alert"), alert("alert"), alert("watch"), alert("alert", false)] },
  });
  await expect(card.getByTestId("home-danger")).toHaveText("2");
  await expect(card.getByTestId("home-watch")).toHaveText("1");
});

test("before today's run: shows yesterday's forecast with its date", async ({ page }) => {
  const card = await open(page, "2026-07-14T00:30:00Z", { "2026-07-13": { status: 200 } });
  await expect(card).toContainText("Today's forecast is not in yet");
  await expect(card).toContainText("13 Jul 2026");
  await expect(card).not.toContainText("No flood alerts today");
});

test("server failure is never shown as 'no alerts'", async ({ page }) => {
  const card = await open(page, "2026-12-18T06:00:00Z", { "2026-12-18": { status: 500 } });
  await expect(card).toContainText("Forecast temporarily unavailable");
  await expect(card).not.toContainText("No flood alerts");
});

test("the simulation is one clearly named click away", async ({ page }) => {
  await open(page, "2026-12-18T06:00:00Z", { "2026-12-18": { status: 200 } });
  await expect(page.getByRole("link", { name: "See how it works in a flood" })).toHaveAttribute("href", "/alerts?source=scenario");
});
