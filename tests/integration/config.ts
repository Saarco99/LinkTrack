import { existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseEnv } from "node:util";
import { testLicence } from "../support/licence";

// The integration suite owns its own database and wipes it on every run, so it
// never touches dev data. Only DEV_POSTGRES_PORT is read from .env.
function devPostgresPort(): string {
  if (process.env.DEV_POSTGRES_PORT) return process.env.DEV_POSTGRES_PORT;
  if (!existsSync(".env")) return "5432";
  return parseEnv(readFileSync(".env", "utf8")).DEV_POSTGRES_PORT ?? "5432";
}

export const INTEGRATION_DATABASE_URL =
  process.env.INTEGRATION_DATABASE_URL ??
  `postgres://linktrack:linktrack@localhost:${devPostgresPort()}/linktrack_test`;

/** Fixed, test-only values: the suite never reads real secrets. */
export const integrationEnv = {
  NODE_ENV: "test",
  DATABASE_URL: INTEGRATION_DATABASE_URL,
  APP_URL: "http://localhost:3000",
  AUTH_SECRET: "integration-tests-only-not-a-real-secret",
  ENCRYPTION_KEY: Buffer.alloc(32, 11).toString("base64"),
  ENCRYPTION_KEY_PREVIOUS: "",
  LOG_LEVEL: "error",
  UPLOADS_DIR: path.join(tmpdir(), "linktrack-integration-uploads"),
  // Licensed like the hosted site, with the test key; the personal-copy tests
  // remove it for their own file.
  LINKTRACK_LICENCE: testLicence(),
  // The suite runs from source, as a test build: the test key counts.
  LINKTRACK_TEST_BUILD: "1",
} as const;
