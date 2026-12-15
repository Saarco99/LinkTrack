import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { env } from "@/lib/env";
import * as schema from "./schema";

export type Database = NodePgDatabase<typeof schema>;

// Cached on globalThis so dev-server hot reloads reuse one pool instead of
// opening a new one on every change.
const globalForDb = globalThis as unknown as { linktrackPool?: Pool; linktrackDb?: Database };

export function getPool(): Pool {
  globalForDb.linktrackPool ??= new Pool({ connectionString: env().DATABASE_URL, max: 10 });
  return globalForDb.linktrackPool;
}

export function db(): Database {
  globalForDb.linktrackDb ??= drizzle({ client: getPool(), schema, casing: "snake_case" });
  return globalForDb.linktrackDb;
}

/** For scripts and tests that must exit cleanly. The next db() call reconnects. */
export async function closeDb(): Promise<void> {
  const pool = globalForDb.linktrackPool;
  globalForDb.linktrackPool = undefined;
  globalForDb.linktrackDb = undefined;
  await pool?.end();
}
