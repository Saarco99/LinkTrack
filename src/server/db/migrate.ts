import path from "node:path";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";

const log = logger.child({ component: "migrate" });

async function main() {
  const migrationsFolder = path.resolve(process.env.MIGRATIONS_DIR ?? "src/server/db/migrations");
  const pool = new Pool({ connectionString: env().DATABASE_URL, max: 1 });
  try {
    await migrate(drizzle({ client: pool }), { migrationsFolder });
    log.info("migrations applied");
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  log.error("migration failed", { error });
  process.exitCode = 1;
});
