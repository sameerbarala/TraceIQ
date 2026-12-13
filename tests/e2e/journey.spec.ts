// End-to-end judge journey against the running Docker Compose stack.
// Credentials come from ../../.env (BOOTSTRAP_ADMIN_*). Run: cd tests/e2e && npx playwright test
import { expect, test, type Page } from "@playwright/test";
import { execFileSync } from "node:child_process";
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

// Breaks are started from the Terminal, exactly as a person would (TraceIQ has no button for it).
const fault = (...args: string[]) => execFileSync(path.resolve(import.meta.dirname, "../../fault-lab/scripts/fault.sh"), args,
  { encoding: "utf8", timeout: 120_000, env: { ...process.env, PATH: `${process.env.HOME}/.docker/bin:${process.env.PATH}` } });

test("judge journey: healthy order → fault → incident → investigation → review/recovery → report", async ({ page, context }) => {
  await login(page);
  fault("clear");

  // healthy order
  const shop = await context.newPage();
  await expect(await checkout(shop)).toContainText("Order confirmed", { timeout: 20_000 });

  // controlled fault (F05: payment internal error) from the Terminal script, then failing orders
  expect(fault("F05")).toContain("error_rate=1.0");
  await expect(await checkout(shop)).toContainText("Checkout failed", { timeout: 20_000 });
  expect(fault("orders", "10")).toMatch(/0 paid, 10 failed/);
  await page.waitForTimeout(15_000); // let Prometheus scrape and spans flush

  // telemetry shows errors
  await page.goto("/app/telemetry?tab=logs");
  await page.getByLabel("Level").selectOption("ERROR");
  await expect(page.getByText("payment processor internal error").first()).toBeVisible();

  // incident + investigation
  // started from the dashboard, which must notice the disruption by itself
  await page.goto("/app");
  await page.getByRole("link", { name: "Investigate this" }).click({ timeout: 60_000 });
  await expect(page.getByPlaceholder(/customers are unable/)).toHaveValue(/Observed now: .*failing/);
  await page.getByPlaceholder("Checkout requests failing").fill("Checkout disruption (automated test)");
  await page.getByRole("button", { name: "Create and investigate" }).click();
  await expect(page.getByText("Investigation progress")).toBeVisible();
  const status = page.locator("text=/run v1 · (completed|inconclusive|failed)/");
  await expect(status).toBeVisible({ timeout: 240_000 });
  const text = (await status.textContent()) ?? "";

  if (text.includes("completed")) {
    await page.getByRole("button", { name: /^E\d{3}$/ }).first().click();
    await expect(page.getByText(/Collected evidence \(sensitive values redacted\)/)).toBeVisible();
    await page.getByLabel("Close").click();
    // The test plays the human reviewer, who knows F05 was started. If Gemini's top answer is wrong, correct it
    // (that is what the review step is for); the approved recovery must then still clear the fault by itself.
    const top = (await page.getByLabel("Hypothesis being confirmed").locator("option:checked").textContent()) ?? "";
    if (!/payment-service — application_error/.test(top)) {
      await page.getByRole("button", { name: "Correct", exact: true }).click();
      await page.getByLabel("Actual component").selectOption("payment-service");
      await page.getByLabel("Actual cause category").selectOption("application_error");
    }
    await page.getByRole("button", { name: "Submit decision" }).click();
    await expect(page.getByRole("button", { name: "Approve recovery" })).toBeVisible();
    await page.getByRole("button", { name: "Approve recovery" }).click();
    // Strict on purpose: the approved recovery itself must clear the fault, not the Terminal reset.
    await page.getByRole("button", { name: "Perform approved recovery" }).click({ timeout: 15_000 });
    await page.getByRole("button", { name: "Verify recovery now" }).click();
    await expect(page.getByText("Recovery verified").first()).toBeVisible({ timeout: 90_000 });
  } else {
    // Without a working Gemini key the run must be reported as inconclusive, never fabricated.
    await expect(page.getByText(/gemini_/).first()).toBeVisible();
    fault("clear");
  }
  await page.getByRole("link", { name: "Report", exact: true }).click();
  await expect(page.getByText("Known limitations")).toBeVisible();
  await expect(await checkout(shop)).toContainText("Order confirmed", { timeout: 20_000 });
});
