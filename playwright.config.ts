import { existsSync } from "node:fs";
import { defineConfig, devices } from "@playwright/test";

// Picks up DEV_POSTGRES_PORT and friends for local runs. CI sets env directly.
if (existsSync(".env")) process.loadEnvFile(".env");

const {
  E2E_AUTH_SECRET,
  E2E_BASE_URL,
  E2E_DATABASE_URL,
  E2E_ENCRYPTION_KEY,
  E2E_MAIL_BASE_URL,
  E2E_MAIL_DATABASE_URL,
  E2E_MAIL_PORT,
  E2E_PORT,
  E2E_UPLOADS_DIR,
} = await import("./tests/e2e/config");
const { MAILPIT_SMTP_HOST, MAILPIT_SMTP_PORT } = await import("./tests/support/mailpit");

// Point the suite at an instance that is already running, such as a fresh
// `docker compose up`. Its database must be empty: the suite signs up the owner.
const external = process.env.E2E_EXTERNAL_BASE_URL;

// The account email specs need a second instance with a mailer; they run only
// against the instances this config starts.
const ACCOUNT_EMAIL_SPECS = /account-emails\.spec\.ts/;

// Fixed, test-only secrets: these databases are thrown away after every run.
const serverEnv = {
  HOSTNAME: "localhost",
  AUTH_SECRET: E2E_AUTH_SECRET,
  ENCRYPTION_KEY: E2E_ENCRYPTION_KEY,
  UPLOADS_DIR: E2E_UPLOADS_DIR,
  LOG_LEVEL: "warn",
  NEXT_TELEMETRY_DISABLED: "1",
  // .env is loaded above and may hold the instance's real mailer. Blank it,
  // so no test can send a real email; the account-emails instance below
  // points it at Mailpit instead. The env parser treats "" as unset.
  SYSTEM_SMTP_HOST: "",
  SYSTEM_SMTP_PORT: "",
  SYSTEM_SMTP_SECURITY: "",
  SYSTEM_SMTP_USERNAME: "",
  SYSTEM_SMTP_PASSWORD: "",
  SYSTEM_MAIL_FROM: "",
  SYSTEM_MAIL_FROM_NAME: "",
};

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
  projects: [
    {
      name: "chromium",
      testIgnore: ACCOUNT_EMAIL_SPECS,
      use: { ...devices["Desktop Chrome"] },
    },
    ...(external
      ? []
      : [
          {
            name: "account-emails",
            testMatch: ACCOUNT_EMAIL_SPECS,
            use: { ...devices["Desktop Chrome"], baseURL: E2E_MAIL_BASE_URL },
            // Starts after the main server, which builds, and after global
            // setup, which creates this instance's database.
            webServer: {
              command: "pnpm start",
              url: `${E2E_MAIL_BASE_URL}/sign-in`,
              reuseExistingServer: false,
              timeout: 60_000,
              env: {
                ...serverEnv,
                PORT: String(E2E_MAIL_PORT),
                DATABASE_URL: E2E_MAIL_DATABASE_URL,
                APP_URL: E2E_MAIL_BASE_URL,
                ALLOW_SIGNUP: "true",
                // Mailpit accepts any login but asks for one.
                SYSTEM_SMTP_HOST: MAILPIT_SMTP_HOST,
                SYSTEM_SMTP_PORT: String(MAILPIT_SMTP_PORT),
                SYSTEM_SMTP_SECURITY: "none",
                SYSTEM_SMTP_USERNAME: "accounts@example.com",
                SYSTEM_SMTP_PASSWORD: "mailpit-accepts-any-password",
                SYSTEM_MAIL_FROM: "accounts@example.com",
              },
            },
          },
        ]),
  ],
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
          ...serverEnv,
          PORT: String(E2E_PORT),
          DATABASE_URL: E2E_DATABASE_URL,
          APP_URL: E2E_BASE_URL,
          ALLOW_SIGNUP: "false",
        },
      },
});
