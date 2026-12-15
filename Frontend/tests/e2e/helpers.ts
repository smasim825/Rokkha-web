import type { Page } from "@playwright/test";

/**
 * The login page leads with one-click entry; the email form sits behind "Sign in with your own account (email)".
 * Call this once the /login page is open and before filling Email and Password. It does nothing if the form is already showing.
 */
export async function showEmailLogin(page: Page): Promise<void> {
  const email = page.getByLabel("Email");
  if (await email.isVisible().catch(() => false)) return;
  await page.getByRole("button", { name: /Sign in with your own account/ }).click();
  await email.waitFor({ state: "visible" });
}
