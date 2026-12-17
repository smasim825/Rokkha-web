import { test, expect, type Page } from "@playwright/test";

// A real location must never be given an invented shelter, status or walking route.
test.use({ geolocation: { latitude: 24.62, longitude: 90.71 }, permissions: ["geolocation"] });

async function checkMyLocation(page: Page, assets: object[]) {
  await page.route("**/assets/near?*", (route) => route.fulfill({ json: { results: assets } }));
  await page.addInitScript(() => localStorage.setItem("rokkha_lang", "en"));
  await page.goto("/map?layer=forecast");
  await page.waitForSelector(".rk-pin", { state: "attached", timeout: 30_000 });
  await page.getByRole("button", { name: "Check my location" }).first().click();
}

test("a GPS point shows mapped places marked unchecked, and no invented shelter or route", async ({ page }) => {
  await checkMyLocation(page, [
    { asset: { id: "t1", name: "Nandail Upazilla Health Complex", asset_type: "hospital" }, distance_kilometers: 6.3 },
  ]);
  const places = page.getByTestId("mapped-places").first();
  await expect(places).toContainText("Nandail Upazilla Health Complex", { timeout: 30_000 });
  await expect(places).toContainText("not checked on the ground");
  await expect(page.getByText(/Go to the nearest shelter|Follow the blue line|room for/i)).toHaveCount(0);
});

test("with no mapped place nearby, it says so and gives the helplines", async ({ page }) => {
  await checkMyLocation(page, []);
  const places = page.getByTestId("mapped-places").first();
  await expect(places).toContainText("No mapped shelter or clinic", { timeout: 30_000 });
  await expect(places.locator('a[href="tel:1090"]')).toBeVisible();
  await expect(places.locator('a[href="tel:999"]')).toBeVisible();
});
