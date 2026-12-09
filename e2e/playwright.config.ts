import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests",
  // The tests share one stack and its budget state, so they run one after another.
  workers: 1,
  fullyParallel: false,
  timeout: 90_000,
  expect: { timeout: 30_000 },
  retries: 0,
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: process.env.LIBRECHAT_URL ?? "http://127.0.0.1:3080",
    // English UI, as for the family.
    locale: "en-US",
    viewport: { width: 1280, height: 860 },
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
});
