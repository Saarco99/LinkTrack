import type { PgBoss } from "pg-boss";
import type { Logger } from "@/lib/logger";
import {
  HEALTH_QUEUE,
  HEALTH_SCHEDULE,
  runHealthCheck,
  type HealthCheckDeps,
  type HealthJobData,
} from "./health";

export interface JobDeps {
  pingDatabase: HealthCheckDeps["pingDatabase"];
  logger: Logger;
}

/** Creates every queue, its schedule and its worker. Called once at worker start. */
export async function registerJobs(boss: PgBoss, deps: JobDeps): Promise<void> {
  await boss.createQueue(HEALTH_QUEUE);
  await boss.schedule(HEALTH_QUEUE, HEALTH_SCHEDULE, {
    trigger: "schedule",
  } satisfies HealthJobData);
  await boss.work(HEALTH_QUEUE, async ([job]) => {
    if (!job) return;
    await runHealthCheck(job.data, {
      pingDatabase: deps.pingDatabase,
      now: () => Date.now(),
      logger: deps.logger.child({ job: HEALTH_QUEUE, jobId: job.id }),
    });
  });
  await boss.send(HEALTH_QUEUE, { trigger: "startup" } satisfies HealthJobData);
}
