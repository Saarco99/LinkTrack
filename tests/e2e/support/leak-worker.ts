/*
 * The worker's leak check jobs, and only those, for the suite's own server.
 * The rest of the worker stays off: other specs rely on emails staying in
 * the paced queue. Started by global setup once the database is fresh.
 */
import { PgBoss } from "pg-boss";
import { logger } from "@/lib/logger";
import { registerLeakCheckJobs, registerLeakSweepJob } from "@/server/jobs";

const boss = new PgBoss({
  connectionString: process.env.DATABASE_URL ?? "",
  application_name: "linktrack-e2e-leak-worker",
});
boss.on("error", (error: unknown) => logger.error("queue error", { error }));
await boss.start();
await registerLeakCheckJobs(boss, logger, { pollingIntervalSeconds: 0.5 });
await registerLeakSweepJob(boss, logger);
// Global setup waits for this line.
process.stdout.write("leak worker ready\n");

process.once("SIGTERM", () => {
  void boss.stop({ graceful: false }).finally(() => process.exit(0));
});
