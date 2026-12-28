import { defineConfig, devices } from "@playwright/test";

const APP_COUNT = 4;
const PHONE_ONLY = /phone\.spec\.ts/;
const PHONE_TESTS = /(phone|drawing)\.spec\.ts/;
const STARTUP_TESTS = /startup\.spec\.ts/;
const desktop = { viewport: { width: 1200, height: 700 } };

export default defineConfig({
  testDir: "tests/e2e",
  globalSetup: "./tests/e2e/global-setup.ts",
  globalTeardown: "./tests/e2e/global-teardown.ts",
  workers: APP_COUNT,
  forbidOnly: Boolean(process.env["CI"]),
  timeout: 90_000,
  expect: { timeout: 10_000 },
  reporter: [["list"], ["html", { open: "never" }]],
  use: { trace: "retain-on-failure" },
  projects: [
    { name: "startup", testMatch: STARTUP_TESTS },
    {
      name: "chromium",
      testIgnore: [PHONE_ONLY, STARTUP_TESTS],
      use: { ...devices["Desktop Chrome"], ...desktop },
    },
    {
      name: "chromium-high-density",
      testIgnore: [PHONE_ONLY, STARTUP_TESTS],
      use: { ...devices["Desktop Chrome"], ...desktop, deviceScaleFactor: 2 },
    },
    {
      name: "firefox",
      testIgnore: [PHONE_ONLY, STARTUP_TESTS],
      use: { ...devices["Desktop Firefox"], ...desktop },
    },
    {
      name: "webkit",
      testIgnore: [PHONE_ONLY, STARTUP_TESTS],
      use: { ...devices["Desktop Safari"], ...desktop },
    },
    { name: "android", testMatch: PHONE_TESTS, use: devices["Pixel 7"] },
    { name: "iphone", testMatch: PHONE_TESTS, use: devices["iPhone 15"] },
  ],
});
