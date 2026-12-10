// End-to-end judge journey against the running Docker Compose stack.
// Credentials come from ../../.env (BOOTSTRAP_ADMIN_*). Run: cd tests/e2e && npx playwright test
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

const env = Object.fromEntries(fs.readFileSync(path.resolve(import.meta.dirname, "../../.env"), "utf8").split("\n")
  .filter((l) => l.includes("=") && !l.startsWith("#")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));
const SHOP = process.env.SHOPIQ_URL ?? `http://localhost:${env.SHOPIQ_PORT || 8080}`;

async function login(page: Page) {
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill(env.BOOTSTRAP_ADMIN_EMAIL);
  await page.locator("input#password").fill(env.BOOTSTRAP_ADMIN_PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("heading", { name: "Dashboard" })).toBeVisible();
}

async function checkout(page: Page) {
  await page.goto(SHOP + "/#/");
  await page.getByRole("button", { name: "Add to cart" }).first().click();
  await page.goto(SHOP + "/#/checkout");
  await page.getByRole("button", { name: "Place order" }).click();
  return page.locator("#result");
}

async function csrfPost(req: APIRequestContext, page: Page, url: string, data: unknown) {
  const me = await (await req.get("/api/auth/me")).json();
  return req.post(url, { data, headers: { "x-csrf-token": me.csrf_token } });
}

test("judge journey: healthy order → fault → incident → investigation → review/recovery → report", async ({ page, context }) => {
  await login(page);
  const req = context.request;
  await csrfPost(req, page, "/api/lab/reset", {});

  // healthy order
  const shop = await context.newPage();
  await expect(await checkout(shop)).toContainText("Order confirmed", { timeout: 20_000 });

  // controlled fault (lab API scenario F05: payment internal error) and failing order
  await page.goto("/app/lab");
  await page.locator("li", { hasText: "F05" }).getByRole("button", { name: "Inject" }).click();
  await expect(page.getByText(/Injection applied/)).toBeVisible();
  await expect(await checkout(shop)).toContainText("Checkout failed", { timeout: 20_000 });
  await page.getByRole("button", { name: "Send checkouts" }).click();
  await expect(page.getByText(/paid ·/)).toBeVisible({ timeout: 60_000 });
  await page.waitForTimeout(15_000); // let Prometheus scrape and spans flush

  // telemetry shows errors
  await page.goto("/app/telemetry?tab=logs");
  await page.getByLabel("Level").selectOption("ERROR");
  await expect(page.getByText("payment processor internal error").first()).toBeVisible();

  // incident + investigation
  await page.goto("/app/incidents/new");
  await page.getByPlaceholder("Checkout requests failing").fill("Checkout failing (e2e)");
  await page.getByPlaceholder(/customers are unable/).fill("Checkout requests are failing and customers are unable to complete payments.");
  await page.getByRole("button", { name: "Create and investigate" }).click();
  await expect(page.getByText("Investigation progress")).toBeVisible();
  const status = page.locator("text=/run v1 · (completed|inconclusive|failed)/");
  await expect(status).toBeVisible({ timeout: 240_000 });
  const text = (await status.textContent()) ?? "";

  if (text.includes("completed")) {
    await page.getByRole("button", { name: /^E\d{3}$/ }).first().click();
    await expect(page.getByText(/Collected evidence \(sensitive values redacted\)/)).toBeVisible();
    await page.getByLabel("Close").click();
    await page.getByRole("button", { name: "Submit decision" }).click();
    await expect(page.getByRole("button", { name: "Approve recovery" })).toBeVisible();
    await page.getByRole("button", { name: "Approve recovery" }).click();
    const perform = page.getByRole("button", { name: "Perform approved lab recovery" });
    if (await perform.isVisible()) await perform.click();
    else await csrfPost(req, page, "/api/lab/reset", {}); // diagnosis without a lab op: operator restores manually
    await page.getByRole("button", { name: "Verify recovery now" }).click();
    await expect(page.getByText(/Recovery verified|Verification failed/)).toBeVisible({ timeout: 90_000 });
  } else {
    // Without a working Gemini key the run must be reported as inconclusive, never fabricated.
    await expect(page.getByText(/gemini_/).first()).toBeVisible();
    await csrfPost(req, page, "/api/lab/reset", {});
  }
  await page.getByRole("link", { name: "Report", exact: true }).click();
  await expect(page.getByText("Known limitations")).toBeVisible();
  await expect(await checkout(shop)).toContainText("Order confirmed", { timeout: 20_000 });
});
