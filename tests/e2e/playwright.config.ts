import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: ".", timeout: 300_000, retries: 0, workers: 1, reporter: [["list"]],
  use: { baseURL: process.env.TRACEIQ_URL ?? "http://localhost:5173", trace: "retain-on-failure", viewport: { width: 1440, height: 900 } },
});
