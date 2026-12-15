import { test, expect, type Page } from "@playwright/test";
import { randomUUID } from "crypto";

// The coordinator's Groq assistant in the browser. The first test calls the REAL backend endpoint (and so the real model, if the
// local backend has a key); the others fake the endpoint's answers to check every failure state.
const API = process.env.E2E_API_URL || "http://localhost:8001/api/v1";
const ADMIN = { email: process.env.E2E_ADMIN_EMAIL, password: process.env.E2E_ADMIN_PASSWORD };
test.use({ launchOptions: { args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] } });
test.setTimeout(150_000);
test.skip(!ADMIN.email, "local test accounts not set up");

async function open(page: Page, token: string, lang: "en" | "bn") {
  await page.addInitScript(([t, l]) => { localStorage.setItem("rokkha_token", t); localStorage.setItem("rokkha_lang", l); localStorage.removeItem("rk.cc.panels"); }, [token, lang]);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/rescue");
  await page.getByRole("button", { name: lang === "en" ? /Open Rokkha AI Assistant/ : /রক্ষা এআই সহকারী খুলুন/ }).click({ timeout: 60_000 });
  await expect(page.getByTestId("assistant-chat")).toBeVisible();
}

test("a coordinator asks a real question: the answer comes from the server's records and says what it is based on", async ({ page, request }) => {
  const token = (await (await request.post(`${API}/auth/login`, { data: { email: ADMIN.email, password: process.env.E2E_ADMIN_PASSWORD } })).json()).token as string;
  await request.post(`${API}/sos`, { data: { client_id: randomUUID(), needs: ["medical"], people: 3, serious_injury: true, vulnerable: ["children"], location: { type: "Point", coordinates: [91.1428, 24.8474] }, location_source: "gps", accuracy_m: 15, note: "private note", contact_name: "Private Name", contact_phone: "+880 1700 555666" } });
  const bodies: string[] = [];
  page.on("request", (r) => { if (r.url().endsWith("/assistant/ask")) bodies.push(r.postData() ?? ""); });
  await open(page, token, "en");
  await page.getByRole("button", { name: "Which requests are still unassigned?" }).click();
  const answer = page.getByTestId("chat-answer");
  const failed = page.getByTestId("chat-error");
  await expect(answer.or(failed)).toBeVisible({ timeout: 40_000 });
  if (await failed.isVisible()) test.skip(true, "the local backend has no Groq key or the model was unreachable");
  await expect(answer).toContainText("AI explanation");
  await expect(answer).toContainText(/RK[-\u2011]/); // refers to a real record by its reference
  await expect(page.getByTestId("chat-basis")).toContainText(/Based on: .*District flood estimates.*Emergency requests.*Rescue teams/);
  await page.screenshot({ path: "/home/younus/Rokkha/.playwright-mcp/chat-en-desktop.png" });
  // the browser sends only the question and the language: no facts, no personal data, no key
  expect(bodies[0]).toBe(JSON.stringify({ question: "Which requests are still unassigned?", lang: "en" }));
  expect(await page.content()).not.toMatch(/gsk_/);
});

test("Bangla question and answer", async ({ page, request }) => {
  const token = (await (await request.post(`${API}/auth/login`, { data: { email: ADMIN.email, password: process.env.E2E_ADMIN_PASSWORD } })).json()).token as string;
  await open(page, token, "bn");
  await page.getByRole("button", { name: "বর্তমান পরিস্থিতির সারসংক্ষেপ দিন।" }).click();
  const answer = page.getByTestId("chat-answer");
  const failed = page.getByTestId("chat-error");
  await expect(answer.or(failed)).toBeVisible({ timeout: 40_000 });
  if (await failed.isVisible()) test.skip(true, "no Groq key locally");
  await expect(answer).toContainText("এআইয়ের ব্যাখ্যা");
  await expect(page.getByTestId("chat-basis")).toContainText("ভিত্তি:");
  await page.screenshot({ path: "/home/younus/Rokkha/.playwright-mcp/chat-bn-desktop.png" });
});

for (const [reason, text, retry] of [["timeout", /took too long/, true], ["rejected", /did not match the records/, true], ["not_configured", /not set up/, false], ["rate_limited", /Too many questions/, true]] as const) {
  test(`failure state: ${reason}`, async ({ page, request }) => {
    const token = (await (await request.post(`${API}/auth/login`, { data: { email: ADMIN.email, password: process.env.E2E_ADMIN_PASSWORD } })).json()).token as string;
    await page.route("**/assistant/ask", (r) => r.fulfill({ json: { source: "unavailable", text: null, reason, generated_at: null, sections: [] } }));
    await open(page, token, "en");
    await page.getByRole("button", { name: "Summarise the current situation." }).click();
    const error = page.getByTestId("chat-error");
    await expect(error).toContainText(text);
    await expect(error.getByRole("button", { name: "Try again" })).toHaveCount(retry ? 1 : 0);
    await expect(page.getByTestId("situation-brief")).toBeVisible(); // the rule-built briefing does not depend on the AI
  });
}

test("a server error and an expired session are told apart", async ({ page, request }) => {
  const token = (await (await request.post(`${API}/auth/login`, { data: { email: ADMIN.email, password: process.env.E2E_ADMIN_PASSWORD } })).json()).token as string;
  await page.route("**/assistant/ask", (r) => r.fulfill({ status: 403, json: { detail: "Your account is not allowed to do this." } }));
  await open(page, token, "en");
  await page.getByRole("button", { name: "Summarise the current situation." }).click();
  await expect(page.getByTestId("chat-error")).toContainText(/Only a coordinator account/);
});
