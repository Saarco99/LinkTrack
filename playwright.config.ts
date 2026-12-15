import { existsSync } from "node:fs";
import { defineConfig, devices } from "@playwright/test";

// Picks up DEV_POSTGRES_PORT and friends for local runs. CI sets env directly.
if (existsSync(".env")) process.loadEnvFile(".env");

const {
  E2E_AUTH_SECRET,
  E2E_BASE_URL,
  E2E_DATABASE_URL,
  E2E_ENCRYPTION_KEY,
  E2E_PORT,
  E2E_UPLOADS_DIR,
} = await import("./tests/e2e/config");

// Point the suite at an instance that is already running, such as a fresh
// `docker compose up`. Its database must be empty: the suite signs up the owner.
const external = process.env.E2E_EXTERNAL_BASE_URL;

export default defineConfig({
  testDir: "./tests/e2e",
  globalSetup: external ? undefined : "./tests/e2e/global-setup.ts",
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: external ?? E2E_BASE_URL,
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: external
    ? undefined
    : {
        // CI builds in an earlier step; locally the suite builds what it tests.
        command: process.env.CI ? "pnpm start" : "pnpm build && pnpm start",
        // A static page: /api/health needs the database, which global setup creates
        // only after the server is up.
        url: `${E2E_BASE_URL}/sign-in`,
        reuseExistingServer: false,
        timeout: 240_000,
        env: {
          PORT: String(E2E_PORT),
          HOSTNAME: "localhost",
          DATABASE_URL: E2E_DATABASE_URL,
          APP_URL: E2E_BASE_URL,
          // Fixed, test-only secrets: this database is thrown away after every run.
          AUTH_SECRET: E2E_AUTH_SECRET,
          ENCRYPTION_KEY: E2E_ENCRYPTION_KEY,
          UPLOADS_DIR: E2E_UPLOADS_DIR,
          ALLOW_SIGNUP: "false",
          LOG_LEVEL: "warn",
          NEXT_TELEMETRY_DISABLED: "1",
        },
      },
});
