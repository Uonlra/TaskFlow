import { defineConfig } from "@playwright/test";

const useBuild = process.env.PLAYWRIGHT_USE_BUILD === "1";
const port = useBuild ? 3100 : 3000;
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: "./test/e2e",
  testMatch: "**/*.spec.ts",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 2 : 0,
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL,
    trace: "on-first-retry",
    screenshot: "only-on-failure",
  },
  webServer: {
    command: useBuild ? `pnpm start --hostname 127.0.0.1 --port ${port}` : "pnpm dev",
    env: { PLAYWRIGHT_TEST: "1" },
    url: baseURL,
    reuseExistingServer: !useBuild && !process.env.CI,
    timeout: 120_000,
  },
});
