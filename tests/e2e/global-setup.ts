import { execFileSync } from "node:child_process";
import { Client } from "pg";
import { E2E_DATABASE_URL } from "./config";

export default async function globalSetup() {
  const target = new URL(E2E_DATABASE_URL);
  const database = target.pathname.slice(1);
  if (!/^[a-z0-9_]+_e2e$/.test(database)) {
    throw new Error(
      "E2E_DATABASE_URL must name a database ending in _e2e; it is dropped on every run",
    );
  }

  const maintenance = new URL(target);
  maintenance.pathname = "/postgres";
  const client = new Client({ connectionString: maintenance.toString() });
  await client.connect();
  try {
    await client.query(`DROP DATABASE IF EXISTS "${database}" WITH (FORCE)`);
    await client.query(`CREATE DATABASE "${database}"`);
  } finally {
    await client.end();
  }

  execFileSync("pnpm", ["db:migrate"], {
    env: { ...process.env, DATABASE_URL: target.toString() },
    stdio: "inherit",
  });
}
