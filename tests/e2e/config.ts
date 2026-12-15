// Settings shared by playwright.config.ts and the global setup. The e2e suite
// owns its own database and wipes it on every run, so it never touches dev data.
const port = process.env.DEV_POSTGRES_PORT ?? "5432";

export const E2E_PORT = 3100;
export const E2E_BASE_URL = `http://localhost:${E2E_PORT}`;
export const E2E_DATABASE_URL =
  process.env.E2E_DATABASE_URL ?? `postgres://linktrack:linktrack@localhost:${port}/linktrack_e2e`;
