import { defineConfig, devices } from "@playwright/test";

// localhost, not 127.0.0.1: chat streams go straight to localhost:3000, and cookies only reach
// it when the page shares that host name
const baseURL = process.env.E2E_BASE_URL ?? "http://localhost:8080";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 2 : 0,
  workers: 1,
  // CI: annotations on the PR, plus a blob per shard that the workflow merges into one report
  reporter: process.env.CI
    ? [["github"], ["line"], ["blob"]]
    : [["list"], ["html", { open: "never" }]],
  use: {
    baseURL,
    channel: process.env.PLAYWRIGHT_CHANNEL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
  },
  projects: [
    { name: "desktop-chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "mobile-chromium", use: { ...devices["Pixel 7"] } },
  ],
  timeout: 120_000,
  expect: { timeout: 15_000 },
});
