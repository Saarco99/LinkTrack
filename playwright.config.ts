import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, devices } from "@playwright/test";

// Picks up DEV_POSTGRES_PORT and friends for local runs. CI sets env directly.
if (existsSync(".env")) process.loadEnvFile(".env");

const {
  E2E_AUTH_SECRET,
  E2E_BACKUP_STATUS_FILE,
  E2E_BASE_URL,
  E2E_FAKE_GOOGLE_URL,
  E2E_DATABASE_URL,
  E2E_ENCRYPTION_KEY,
  E2E_FAKE_POLAR_URL,
  E2E_FAKE_SOUNDCLOUD_URL,
  E2E_MAIL_BASE_URL,
  E2E_MAIL_DATABASE_URL,
  E2E_MAIL_PORT,
  E2E_PERSONAL_BASE_URL,
  E2E_PERSONAL_DATABASE_URL,
  E2E_PERSONAL_PORT,
  E2E_PORT,
  E2E_UPLOADS_DIR,
} = await import("./tests/e2e/config");
const { MAILPIT_SMTP_HOST, MAILPIT_SMTP_PORT } = await import("./tests/support/mailpit");
const { testLicence } = await import("./tests/support/licence");
const { FAKE_GOOGLE_CLIENT_ID, FAKE_GOOGLE_CLIENT_SECRET } =
  await import("./tests/support/fake-google");
const { FAKE_SOUNDCLOUD_CLIENT_ID, FAKE_SOUNDCLOUD_CLIENT_SECRET } =
  await import("./tests/support/fake-soundcloud");

// Point the suite at an instance that is already running, such as a fresh
// `docker compose up`. Its database must be empty: the suite signs up the owner.
const external = process.env.E2E_EXTERNAL_BASE_URL;

// These specs need the second instance: one with a mailer and with plans on,
// Connect Gmail on against a fake Google, Connect SoundCloud on against a fake
// SoundCloud, and without the programs that mark downloads. They run only against the instances this config starts.
const SECOND_INSTANCE_SPECS =
  /(?:account-emails|artist-page-admins|artist-page-player|billing|catalog|listener-account|listening-look|listening-pro-extras|page-versions|phone-notifications|plans|server-alerts|without-marks|gmail-connect|soundcloud-connect|guide-pictures-second|pool-artist|pool-downloads|pool-feed|pool-full-track|pool-inbox|pool-line|pool-links|pool-live|pool-mine|pool-navigation|pool-offline|pool-out-now|private-pools|private-pools-music|sent-to-you-plans|testers|track-pool)\.spec\.ts/;

// Runs only against the personal-copy instance this config starts.
const PERSONAL_COPY_SPECS = /personal-copy\.spec\.ts/;

// Its first visitor signs up and owns the instance, so it needs the main
// instance empty: it runs as its own project before every other spec there,
// whatever the file names.
const FIRST_OWNER_SPECS = /auth\.spec\.ts/;

// Stand-ins for audiowmark and LAME, found like the real ones.
const FAKE_PROGRAMS = fileURLToPath(new URL("./tests/e2e/fake-programs", import.meta.url));

// Fixed, test-only secrets: these databases are thrown away after every run.
const serverEnv = {
  HOSTNAME: "localhost",
  AUTH_SECRET: E2E_AUTH_SECRET,
  ENCRYPTION_KEY: E2E_ENCRYPTION_KEY,
  UPLOADS_DIR: E2E_UPLOADS_DIR,
  LOG_LEVEL: "warn",
  PLANS_ENABLED: "false",
  NEXT_TELEMETRY_DISABLED: "1",
  // Licensed like the hosted site, with the test key, which counts only in a
  // test build on localhost. The personal-copy instance below runs without one. A real
  // licence in .env never reaches a test instance.
  LINKTRACK_LICENCE: testLicence(),
  SUPPORT_EMAIL: "",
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
  // The same for the payment company: no test may reach the real one.
  POLAR_ACCESS_TOKEN: "",
  POLAR_SANDBOX: "",
  POLAR_FAKE_URL: "",
  // Likewise a real Google client: Connect Gmail and Google sign-in stay off,
  // except on the second instance, which talks to a fake Google.
  GOOGLE_CLIENT_ID: "",
  GOOGLE_CLIENT_SECRET: "",
  GMAIL_CONNECT_ENABLED: "false",
  GMAIL_CONNECT_FAKE_GOOGLE_URL: "",
  // And SoundCloud: on only on the second instance, against a fake.
  SOUNDCLOUD_CLIENT_ID: "",
  SOUNDCLOUD_CLIENT_SECRET: "",
  SOUNDCLOUD_FAKE_URL: "",
  // No launch video, except on the main instance, which gets a tiny stand-in.
  LAUNCH_VIDEO_PATH: "",
  // And no word about backups, except on the main instance.
  BACKUP_STATUS_FILE: "",
  // Off, except on the main instance, where they are open, and on the second,
  // where they are for admins and testers, as on a new server.
  ARTIST_PAGES: "off",
  // The other way round: testers on the main instance, open on the second.
  SENT_TO_YOU: "off",
  PRIVATE_POOLS: "off",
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
    // As in CI, so a run after midnight or in another country tests the same thing.
    timezoneId: "UTC",
  },
  projects: [
    {
      name: "first-owner",
      testMatch: FIRST_OWNER_SPECS,
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "chromium",
      testIgnore: [FIRST_OWNER_SPECS, SECOND_INSTANCE_SPECS, PERSONAL_COPY_SPECS],
      dependencies: ["first-owner"],
      use: { ...devices["Desktop Chrome"] },
    },
    ...(external
      ? []
      : [
          {
            name: "account-emails",
            testMatch: SECOND_INSTANCE_SPECS,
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
                PLANS_ENABLED: "true",
                POOL_MODE: "open",
                ARTIST_PAGES: "testers",
                SENT_TO_YOU: "open",
                PRIVATE_POOLS: "open",
                SUPPORT_EMAIL: "support@example.com",
                POLAR_ACCESS_TOKEN: "e2e-only-polar-key",
                POLAR_FAKE_URL: E2E_FAKE_POLAR_URL,
                // Mailpit accepts any login but asks for one.
                SYSTEM_SMTP_HOST: MAILPIT_SMTP_HOST,
                SYSTEM_SMTP_PORT: String(MAILPIT_SMTP_PORT),
                SYSTEM_SMTP_SECURITY: "none",
                SYSTEM_SMTP_USERNAME: "accounts@example.com",
                SYSTEM_SMTP_PASSWORD: "mailpit-accepts-any-password",
                SYSTEM_MAIL_FROM: "accounts@example.com",
                GOOGLE_CLIENT_ID: FAKE_GOOGLE_CLIENT_ID,
                GOOGLE_CLIENT_SECRET: FAKE_GOOGLE_CLIENT_SECRET,
                GMAIL_CONNECT_ENABLED: "true",
                GMAIL_CONNECT_FAKE_GOOGLE_URL: E2E_FAKE_GOOGLE_URL,
                SOUNDCLOUD_CLIENT_ID: FAKE_SOUNDCLOUD_CLIENT_ID,
                SOUNDCLOUD_CLIENT_SECRET: FAKE_SOUNDCLOUD_CLIENT_SECRET,
                SOUNDCLOUD_FAKE_URL: E2E_FAKE_SOUNDCLOUD_URL,
              },
            },
          },
          {
            name: "personal-copy",
            testMatch: PERSONAL_COPY_SPECS,
            use: { ...devices["Desktop Chrome"], baseURL: E2E_PERSONAL_BASE_URL },
            webServer: {
              command: "pnpm start",
              url: `${E2E_PERSONAL_BASE_URL}/sign-in`,
              reuseExistingServer: false,
              timeout: 60_000,
              env: {
                ...serverEnv,
                PORT: String(E2E_PERSONAL_PORT),
                DATABASE_URL: E2E_PERSONAL_DATABASE_URL,
                APP_URL: E2E_PERSONAL_BASE_URL,
                // Open sign-up and plans on, to show neither counts without a licence.
                ALLOW_SIGNUP: "true",
                PLANS_ENABLED: "true",
                LINKTRACK_LICENCE: "",
                SUPPORT_EMAIL: "support@example.com",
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
          // Read by `pnpm build` only: a build made for the tests accepts the
          // test licence key on localhost. CI sets it on its build step.
          LINKTRACK_TEST_BUILD: "1",
          PATH: [FAKE_PROGRAMS, process.env.PATH].join(path.delimiter),
          PORT: String(E2E_PORT),
          DATABASE_URL: E2E_DATABASE_URL,
          APP_URL: E2E_BASE_URL,
          ALLOW_SIGNUP: "false",
          ARTIST_PAGES: "open",
          SENT_TO_YOU: "testers",
          PRIVATE_POOLS: "testers",
          BACKUP_STATUS_FILE: E2E_BACKUP_STATUS_FILE,
          LAUNCH_VIDEO_PATH: fileURLToPath(
            new URL("./tests/e2e/fixtures/launch-video.mp4", import.meta.url),
          ),
        },
      },
});
