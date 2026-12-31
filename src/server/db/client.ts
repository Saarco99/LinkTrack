import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import * as schema from "./schema";

export type Database = NodePgDatabase<typeof schema>;

// Cached on globalThis so dev-server hot reloads reuse one pool instead of
// opening a new one on every change.
const globalForDb = globalThis as unknown as { linktrackPool?: Pool; linktrackDb?: Database };

function newPool(): Pool {
  const pool = new Pool({ connectionString: env().DATABASE_URL, max: 10 });
  // A database that restarts closes the connections nobody is using, and an
  // "error" event without a listener ends the process. The pool has dropped the
  // connection by then and opens another one for the next query.
  pool.on("error", (error: Error & { code?: string }) =>
    logger.warn("the database closed an idle connection", {
      component: "database",
      code: error.code,
    }),
  );
  // The pool listens only while nobody uses a connection. One that closes in the
  // middle of a transaction reports it to the connection itself, and its next
  // query then fails, which is where the caller hears of it.
  pool.on("connect", (client) => client.on("error", () => undefined));
  return pool;
}

export function getPool(): Pool {
  globalForDb.linktrackPool ??= newPool();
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
