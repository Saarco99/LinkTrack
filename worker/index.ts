import { PgBoss } from "pg-boss";
import { EnvError, env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { getPool } from "@/server/db/client";
import { registerJobs } from "@/server/jobs";

const log = logger.child({ component: "worker" });

async function main() {
  const config = env();
  const boss = new PgBoss({
    connectionString: config.DATABASE_URL,
    application_name: "linktrack-worker",
  });
  boss.on("error", (error) => log.error("queue error", { error }));

  await boss.start();
  await registerJobs(boss, {
    pingDatabase: async () => {
      await getPool().query("select 1");
    },
    logger: log,
  });
  log.info("worker started");

  let stopping = false;
  const stop = async (signal: NodeJS.Signals) => {
    if (stopping) return;
    stopping = true;
    log.info("worker stopping", { signal });
    // Lets running jobs finish; sends stay idempotent if one is cut off anyway.
    await boss.stop({ graceful: true, timeout: 30_000 });
    await getPool().end();
    process.exit(0);
  };
  process.once("SIGTERM", (signal) => void stop(signal));
  process.once("SIGINT", (signal) => void stop(signal));
}

main().catch((error: unknown) => {
  log.error("worker failed to start", {
    error: error instanceof EnvError ? error.issues : error,
  });
  process.exit(1);
});
