// Sign-up and sign-in in a real browser against the running stack. Creates one throwaway viewer and deactivates it at the end.
import { expect, test } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";

const env = Object.fromEntries(fs.readFileSync(path.resolve(import.meta.dirname, "../../.env"), "utf8").split("\n")
  .filter((l) => l.includes("=") && !l.startsWith("#")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));

test("a new person can sign up, sign out and sign back in", async ({ page, playwright, baseURL }) => {
  const email = `signup-test-${Date.now()}@example.com`;
  const password = `${randomBytes(9).toString("hex")}a1`;
  const pw = page.locator("input#new-password");
  const confirm = page.locator("input#confirm-password");
  const create = page.getByRole("button", { name: "Create account" });
  const dashboard = page.getByRole("heading", { name: "Dashboard" });
  const alert = page.getByRole("alert");

  // mistakes are explained in plain words
  await page.goto("/register");
  await page.getByLabel("Display name").fill("Sign-up test");
  await page.getByLabel("Email").fill("name@nodomain");
  await pw.fill("short");
  await confirm.fill("short");
  await create.click();
  await expect(alert).toContainText("at least 10 characters");
  await pw.fill(password);
  await confirm.fill(password + "x");
  await create.click();
  await expect(alert).toContainText("do not match");
  await confirm.fill(password);
  await create.click();
  await expect(alert).toContainText("full email address");

  // success signs the person straight in, as a viewer who cannot report incidents
  await page.getByLabel("Email").fill(email);
  await create.click();
  await expect(dashboard).toBeVisible();
  try {
    await expect(page.getByText("You have view access")).toBeVisible();
    await expect(page.getByRole("link", { name: /Report an incident|Investigate this/ })).toHaveCount(0);
    await page.reload();
    await expect(dashboard).toBeVisible();
    await page.goto("/login"); // already signed in, so no second form
    await expect(dashboard).toBeVisible();

    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page.getByRole("heading", { name: "Sign in to TraceIQ" })).toBeVisible();
    await page.goto("/app/incidents"); // protected, and remembered for after sign-in
    await page.getByLabel("Email", { exact: true }).fill(email);
    await page.locator("input#password").fill("not-the-password-1");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(alert).toContainText("Incorrect email or password");
    await page.locator("input#password").fill(password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page.getByRole("heading", { name: "Incidents" })).toBeVisible();

    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page.getByRole("heading", { name: "Sign in to TraceIQ" })).toBeVisible();
    await page.goto("/register");
    await page.getByLabel("Display name").fill("Again");
    await page.getByLabel("Email").fill(email);
    await pw.fill(password);
    await confirm.fill(password);
    await create.click();
    await expect(alert).toContainText("already exists");
  } finally {
    const admin = await playwright.request.newContext({ baseURL });
    const me = await (await admin.post("/api/auth/login", { data: { email: env.BOOTSTRAP_ADMIN_EMAIL, password: env.BOOTSTRAP_ADMIN_PASSWORD } })).json();
    const users = await (await admin.get(`/api/admin/users?q=${encodeURIComponent(email)}`)).json();
    const off = await admin.patch(`/api/admin/users/${users.items[0].id}`, { data: { is_active: false }, headers: { "x-csrf-token": me.csrf_token } });
    expect(off.ok()).toBeTruthy();
    await admin.dispose();
  }
});

test("the judge demo account can sign in and investigate", async ({ page }) => {
  test.skip(!env.DEMO_USER_EMAIL, "no demo account configured");
  await page.goto("/login");
  await page.getByLabel("Email", { exact: true }).fill(env.DEMO_USER_EMAIL);
  await page.locator("input#password").fill(env.DEMO_USER_PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("link", { name: /Report an incident|Investigate this/ })).toBeVisible();
});
