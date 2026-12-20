import path from "node:path";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Client, Pool } from "pg";

const MIGRATIONS_FOLDER = path.resolve("src/server/db/migrations");

/** Drops and recreates a throwaway test database, then applies every migration. */
export async function resetTestDatabase(url: string, requiredSuffix: "_e2e" | "_test") {
  await recreateTestDatabase(url, requiredSuffix);
  await applyMigrations(url);
}

/**
 * Drops a throwaway test database and creates it again, empty. The name check
 * keeps a misconfigured URL from wiping a real database.
 */
export async function recreateTestDatabase(url: string, requiredSuffix: "_e2e" | "_test") {
  const target = new URL(url);
  const database = target.pathname.slice(1);
  if (!/^[a-z0-9_]+$/.test(database) || !database.endsWith(requiredSuffix)) {
    throw new Error(
      `the test database name must end in ${requiredSuffix}; it is dropped on every run`,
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
}

/** Applies the migrations a database does not have yet: all of them, or a folder's. */
export async function applyMigrations(url: string, migrationsFolder = MIGRATIONS_FOLDER) {
  const pool = new Pool({ connectionString: url, max: 1 });
  try {
    await migrate(drizzle({ client: pool }), { migrationsFolder });
  } finally {
    await pool.end();
  }
}
