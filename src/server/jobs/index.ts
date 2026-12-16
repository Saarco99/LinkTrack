import type { PgBoss } from "pg-boss";
import type { Logger } from "@/lib/logger";
import { listReplyAccounts } from "@/server/repositories/replies";
import { listAccountsWithWork } from "@/server/repositories/sending";
import { sendDailyDigests } from "@/server/services/daily-digest";
import { syncReplies } from "@/server/services/replies";
import { sendNextEmail } from "@/server/services/sending";
import { systemMailEnabled } from "@/server/services/system-mail";
import {
  DAILY_DIGEST_QUEUE,
  DAILY_DIGEST_SCHEDULE,
  runDailyDigest,
  type DailyDigestJobData,
} from "./daily-digest";
import {
  EMAIL_DISPATCH_QUEUE,
  EMAIL_SWEEP_QUEUE,
  EMAIL_SWEEP_SCHEDULE,
  REPLY_SWEEP_QUEUE,
  REPLY_SWEEP_SCHEDULE,
  REPLY_SYNC_QUEUE,
  dispatchJobData,
  runDispatch,
  runSweep,
  type DispatchJobData,
} from "./email";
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

  await registerEmailJobs(boss, deps.logger);
  if (systemMailEnabled()) await registerDailyDigestJob(boss, deps.logger);
}

async function registerDailyDigestJob(boss: PgBoss, logger: Logger): Promise<void> {
  await boss.createQueue(DAILY_DIGEST_QUEUE);
  await boss.schedule(
    DAILY_DIGEST_QUEUE,
    DAILY_DIGEST_SCHEDULE,
    { trigger: "schedule" } satisfies DailyDigestJobData,
    { tz: "UTC" },
  );
  await boss.work(DAILY_DIGEST_QUEUE, async ([job]) => {
    if (!job) return;
    await runDailyDigest(job.data, {
      send: sendDailyDigests,
      now: () => new Date(),
      logger: logger.child({ job: DAILY_DIGEST_QUEUE, jobId: job.id }),
    });
  });
}

async function registerEmailJobs(boss: PgBoss, logger: Logger): Promise<void> {
  // `stately`: per account at most one run waiting and one running, so two
  // workers never pace the same account against each other.
  await boss.createQueue(EMAIL_DISPATCH_QUEUE, { policy: "stately" });
  await boss.createQueue(EMAIL_SWEEP_QUEUE);
  const scheduleAt = async (data: DispatchJobData, at: Date) => {
    await boss.send(EMAIL_DISPATCH_QUEUE, data, {
      singletonKey: data.accountId,
      startAfter: at,
    });
  };
  await boss.schedule(EMAIL_SWEEP_QUEUE, EMAIL_SWEEP_SCHEDULE, {});
  await boss.work(EMAIL_SWEEP_QUEUE, async () => {
    const accounts = await runSweep({ listAccountsWithWork, scheduleAt, now: () => new Date() });
    if (accounts > 0) logger.debug("email sweep", { accounts });
  });
  await boss.work(EMAIL_DISPATCH_QUEUE, { localConcurrency: 4 }, async ([job]) => {
    if (!job) return;
    await runDispatch(job.data, {
      sendNext: sendNextEmail,
      scheduleAt,
      now: () => new Date(),
    });
  });

  await boss.createQueue(REPLY_SYNC_QUEUE, { policy: "stately" });
  await boss.createQueue(REPLY_SWEEP_QUEUE);
  await boss.schedule(REPLY_SWEEP_QUEUE, REPLY_SWEEP_SCHEDULE, {});
  await boss.work(REPLY_SWEEP_QUEUE, async () => {
    for (const account of await listReplyAccounts()) {
      await boss.send(REPLY_SYNC_QUEUE, account, { singletonKey: account.accountId });
    }
  });
  await boss.work(REPLY_SYNC_QUEUE, async ([job]) => {
    if (!job) return;
    const { workspaceId, accountId } = dispatchJobData.parse(job.data);
    const result = await syncReplies(workspaceId, accountId);
    if (result.kind === "synced" && result.found > 0) {
      logger.info("replies found", { found: result.found });
    }
  });
}
