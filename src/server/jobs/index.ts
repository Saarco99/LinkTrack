import type { PgBoss } from "pg-boss";
import type { Logger } from "@/lib/logger";
import type { MarkingTool } from "@/server/audio/marking-tool";
import { flacPacker } from "@/server/audio/flac-packer";
import { findClipEncoder } from "@/server/audio/clip-encoder";
import { findStreamEncoder, POOL_KBITS } from "@/server/audio/stream-encoder";
import { deleteExpiredAddresses, deleteOldPageDays } from "@/server/repositories/artist-pages";
import { deleteOldPageReports } from "@/server/services/artist-page-reports";
import { listReplyAccounts } from "@/server/repositories/replies";
import { listAccountsWithWork } from "@/server/repositories/sending";
import { clearStreamCopyFailures } from "@/server/repositories/track-audio";
import { fillContactPictures } from "@/server/services/contact-pictures";
import { purgeExpiredSoundCloudChecks } from "@/server/repositories/soundcloud";
import { runNextSoundCloudCheck } from "@/server/services/soundcloud-check";
import { soundCloudClient } from "@/server/services/soundcloud-connect";
import { sendDailyDigests } from "@/server/services/daily-digest";
import { syncReplies } from "@/server/services/replies";
import { sendNextEmail } from "@/server/services/sending";
import { checkServerAlerts, readWebsite } from "@/server/services/server-alerts";
import { packUploads } from "@/server/services/pack-uploads";
import { tendPoolClips } from "@/server/services/pool-clips";
import { tendPoolCopies } from "@/server/services/pool-copies";
import { forgetFailedPoolFiles } from "@/server/services/pool-files";
import { makeStreamCopies, removeLeftoverEncodings } from "@/server/services/stream-copies";
import { draftDueFollowUps } from "@/server/services/follow-ups";
import {
  checkLeakedFile,
  purgeLeakChecks,
  removeLeftoverLeakFiles,
} from "@/server/services/leak-checks";
import { leakFiles } from "@/server/storage/leak-files";
import { sendPhoneNews } from "@/server/services/phone-news";
import { workOutPoolChart } from "@/server/services/pool-chart";
import { workOutFeedTotals } from "@/server/services/pool-for-you";
import { deleteOldChats } from "@/server/services/pool-chats";
import { tidyPoolListens } from "@/server/services/pool-history";
import { tidyPrivateListens } from "@/server/services/private-pool-sound";
import { tidyPrivatePools } from "@/server/services/private-pools";
import { clearOldReportedWords } from "@/server/services/pool-message-reports";
import { deleteOldDownloads } from "@/server/services/pool-downloads";
import { deleteOldPrivateDownloads } from "@/server/services/private-pool-downloads";
import { deleteOldNews, makePoolNews, sendInboxEmails } from "@/server/services/pool-news";
import { tellListenersOfReleases } from "@/server/services/pool-out-now";
import { switchDueReleases } from "@/server/services/release-day";
import { systemMailEnabled } from "@/server/services/system-mail";
import {
  CONTACT_PICTURE_QUEUE,
  CONTACT_PICTURE_SCHEDULE,
  runContactPictureSweep,
} from "./contact-pictures";
import {
  SOUNDCLOUD_CHECK_QUEUE,
  SOUNDCLOUD_CHECK_SCHEDULE,
  runSoundCloudCheckSweep,
} from "./soundcloud-checks";
import {
  DAILY_DIGEST_QUEUE,
  DAILY_DIGEST_QUEUE_OPTIONS,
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
import {
  STREAM_COPY_QUEUE,
  STREAM_COPY_QUEUE_OPTIONS,
  STREAM_COPY_SCHEDULE,
  prepareStreamCopies,
  runStreamCopySweep,
} from "./stream-copies";
import {
  FOLLOW_UP_DRAFT_QUEUE,
  FOLLOW_UP_DRAFT_SCHEDULE,
  runFollowUpDraftSweep,
} from "./follow-ups";
import {
  LEAK_CHECK_QUEUE,
  LEAK_CHECK_QUEUE_OPTIONS,
  LEAK_SWEEP_QUEUE,
  LEAK_SWEEP_SCHEDULE,
  runLeakCheck,
  runLeakSweep,
} from "./leak-checks";
import { RELEASE_DAY_QUEUE, RELEASE_DAY_SCHEDULE, runReleaseDaySweep } from "./release-day";
import {
  PHONE_NEWS_QUEUE,
  PHONE_NEWS_QUEUE_OPTIONS,
  PHONE_NEWS_SCHEDULE,
  runPhoneNews,
} from "./phone-news";
import { POOL_CHART_QUEUE, POOL_CHART_SCHEDULE, runPoolChart } from "./pool-chart";
import { POOL_NEWS_QUEUE, POOL_NEWS_SCHEDULE, runPoolNews } from "./pool-news";
import { WEBSITE_CHECK_QUEUE, WEBSITE_CHECK_SCHEDULE } from "./website-check";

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

  await boss.createQueue(WEBSITE_CHECK_QUEUE);
  await boss.schedule(WEBSITE_CHECK_QUEUE, WEBSITE_CHECK_SCHEDULE, {});
  await boss.work(WEBSITE_CHECK_QUEUE, () => checkServerAlerts(new Date(), () => readWebsite()));

  await registerEmailJobs(boss, deps.logger);
  await boss.createQueue(FOLLOW_UP_DRAFT_QUEUE);
  await boss.schedule(FOLLOW_UP_DRAFT_QUEUE, FOLLOW_UP_DRAFT_SCHEDULE, {}, { tz: "UTC" });
  await boss.work(FOLLOW_UP_DRAFT_QUEUE, async ([job]) => {
    if (!job) return;
    await runFollowUpDraftSweep(job.data, {
      createDrafts: draftDueFollowUps,
      now: () => new Date(),
      logger: deps.logger.child({ job: FOLLOW_UP_DRAFT_QUEUE, jobId: job.id }),
    });
  });
  // `stately`: a slow run never has a second one beside it.
  await boss.createQueue(RELEASE_DAY_QUEUE, { policy: "stately" });
  await boss.schedule(RELEASE_DAY_QUEUE, RELEASE_DAY_SCHEDULE, {}, { tz: "UTC" });
  await boss.work(RELEASE_DAY_QUEUE, async ([job]) => {
    if (!job) return;
    await runReleaseDaySweep(job.data, {
      switchDue: switchDueReleases,
      tellListeners: tellListenersOfReleases,
      now: () => new Date(),
      logger: deps.logger.child({ job: RELEASE_DAY_QUEUE, jobId: job.id }),
    });
  });
  await boss.createQueue(CONTACT_PICTURE_QUEUE, { policy: "stately" });
  await boss.schedule(CONTACT_PICTURE_QUEUE, CONTACT_PICTURE_SCHEDULE, {});
  await boss.work(CONTACT_PICTURE_QUEUE, async ([job]) => {
    if (!job) return;
    await runContactPictureSweep({
      fill: () => fillContactPictures(),
      logger: deps.logger.child({ job: CONTACT_PICTURE_QUEUE, jobId: job.id }),
    });
  });
  // While the pool is off, a run only deletes old points and old days.
  await boss.createQueue(POOL_CHART_QUEUE, { policy: "stately" });
  await boss.schedule(POOL_CHART_QUEUE, POOL_CHART_SCHEDULE, {});
  await boss.work(POOL_CHART_QUEUE, async ([job]) => {
    if (!job) return;
    await runPoolChart({
      tidy: async () => {
        // Nothing to do with the pool: this is the job that tidies every hour.
        await deleteExpiredAddresses(new Date());
        await deleteOldPageReports(new Date());
        await deleteOldPageDays(new Date());
        await tidyPrivatePools();
        await tidyPrivateListens();
        await tidyPoolListens();
      },
      workOut: workOutPoolChart,
      workOutFeed: workOutFeedTotals,
      logger: deps.logger.child({ job: POOL_CHART_QUEUE, jobId: job.id }),
    });
  });
  // Not an hour without a Top 10 after the first start with the pool on.
  await boss.send(POOL_CHART_QUEUE, {});

  // While every pool is off, a run only deletes old chats, downloads, notifications and reported words.
  await boss.createQueue(POOL_NEWS_QUEUE, { policy: "stately" });
  await boss.schedule(POOL_NEWS_QUEUE, POOL_NEWS_SCHEDULE, {});
  await boss.work(POOL_NEWS_QUEUE, async ([job]) => {
    if (!job) return;
    await runPoolNews({
      tidy: async () => {
        await Promise.all([
          deleteOldNews(),
          clearOldReportedWords(),
          deleteOldDownloads(),
          deleteOldPrivateDownloads(),
        ]);
        return deleteOldChats();
      },
      make: makePoolNews,
      email: sendInboxEmails,
      logger: deps.logger.child({ job: POOL_NEWS_QUEUE, jobId: job.id }),
    });
  });
  await boss.createQueue(PHONE_NEWS_QUEUE, PHONE_NEWS_QUEUE_OPTIONS);
  await boss.schedule(PHONE_NEWS_QUEUE, PHONE_NEWS_SCHEDULE, {});
  await boss.work(PHONE_NEWS_QUEUE, async ([job]) => {
    if (!job) return;
    await runPhoneNews({
      send: sendPhoneNews,
      logger: deps.logger.child({ job: PHONE_NEWS_QUEUE, jobId: job.id }),
    });
  });
  if (systemMailEnabled()) await registerDailyDigestJob(boss, deps.logger);
  await registerSoundCloudJob(boss, deps.logger);
  await registerStreamCopyJob(boss, deps.logger);
  await registerLeakCheckJobs(boss, deps.logger);
  await registerLeakSweepJob(boss, deps.logger);
}

/**
 * Find the leak's checks, one at a time per worker: a check keeps a core busy
 * for a minute or more. Without the marking programs each check ends at once
 * as failed, and the error is logged, so no page waits for nothing.
 */
export async function registerLeakCheckJobs(
  boss: PgBoss,
  logger: Logger,
  options: { tool?: MarkingTool | null; pollingIntervalSeconds?: number } = {},
): Promise<void> {
  const jobLogger = logger.child({ job: LEAK_CHECK_QUEUE });
  await boss.createQueue(LEAK_CHECK_QUEUE, LEAK_CHECK_QUEUE_OPTIONS);
  const { pollingIntervalSeconds } = options;
  await boss.work(
    LEAK_CHECK_QUEUE,
    { includeMetadata: true, ...(pollingIntervalSeconds ? { pollingIntervalSeconds } : {}) },
    async ([job]) => {
      if (!job) return;
      return runLeakCheck(job, {
        check: (workspaceId, id, signal) =>
          checkLeakedFile(workspaceId, id, { tool: options.tool, signal }),
        discard: (id) => leakFiles().remove(id),
        now: () => new Date(),
        logger: jobLogger.child({ jobId: job.id }),
      });
    },
  );
}

/** Deletes leak results past their hour, and files no check needs, every minute. */
export async function registerLeakSweepJob(boss: PgBoss, logger: Logger): Promise<void> {
  const sweepLogger = logger.child({ job: LEAK_SWEEP_QUEUE });
  await boss.createQueue(LEAK_SWEEP_QUEUE, { policy: "stately" });
  await boss.schedule(LEAK_SWEEP_QUEUE, LEAK_SWEEP_SCHEDULE, {});
  await boss.work(LEAK_SWEEP_QUEUE, () =>
    runLeakSweep({
      purge: (now) => purgeLeakChecks(boss, now),
      removeFiles: (now) => removeLeftoverLeakFiles(boss, now),
      now: () => new Date(),
      logger: sweepLogger,
    }),
  );
  // Files a stopped worker left behind go now, not at the next minute.
  await boss.send(LEAK_SWEEP_QUEUE, {});
}

async function registerSoundCloudJob(boss: PgBoss, logger: Logger): Promise<void> {
  // Results are deleted on time even when the app's key was removed since.
  const client = soundCloudClient();
  await boss.createQueue(SOUNDCLOUD_CHECK_QUEUE, { policy: "stately" });
  await boss.schedule(SOUNDCLOUD_CHECK_QUEUE, SOUNDCLOUD_CHECK_SCHEDULE, {});
  await boss.work(SOUNDCLOUD_CHECK_QUEUE, async ([job]) => {
    if (!job) return;
    await runSoundCloudCheckSweep({
      purge: () => purgeExpiredSoundCloudChecks(),
      runNext: () => (client === null ? Promise.resolve(null) : runNextSoundCloudCheck({ client })),
      logger: logger.child({ job: SOUNDCLOUD_CHECK_QUEUE, jobId: job.id }),
    });
  });
}

async function registerStreamCopyJob(boss: PgBoss, logger: Logger): Promise<void> {
  const [encoder, poolEncoder, clipEncoder] = await Promise.all([
    findStreamEncoder(process.env.PATH),
    findStreamEncoder(process.env.PATH, POOL_KBITS),
    findClipEncoder(process.env.PATH),
  ]);
  if (encoder === null) {
    logger.info("LAME is not installed: listeners can only hear uploaded MP3 files");
  } else if (!encoder.formats.includes("aiff")) {
    logger.info("audiowmark is not installed: listeners cannot hear uploaded FLAC and AIFF files");
  }
  const packer = await flacPacker();
  if (packer === null) logger.info("flac is not installed: uploads are kept as they are");
  const jobLogger = logger.child({ job: STREAM_COPY_QUEUE });
  await boss.createQueue(STREAM_COPY_QUEUE, STREAM_COPY_QUEUE_OPTIONS);
  await prepareStreamCopies({
    clearFailures: async () => (await clearStreamCopyFailures()) + (await forgetFailedPoolFiles()),
    removeLeftovers: () => removeLeftoverEncodings(),
    logger: jobLogger,
  });
  await boss.schedule(STREAM_COPY_QUEUE, STREAM_COPY_SCHEDULE, {});
  await boss.work(STREAM_COPY_QUEUE, async ([job]) => {
    if (!job) return;
    await runStreamCopySweep({
      make: () => makeStreamCopies({ encoder, signal: job.signal }),
      clips: () => tendPoolClips({ encoder: clipEncoder, signal: job.signal }),
      copies: () => tendPoolCopies({ encoder: poolEncoder, signal: job.signal }),
      pack: () => packUploads({ packer, signal: job.signal }),
      logger: jobLogger.child({ jobId: job.id }),
    });
  });
  // The backfill: files uploaded before stream copies existed, or while the
  // worker was down, get theirs now instead of at the next minute.
  await boss.send(STREAM_COPY_QUEUE, {});
}

async function registerDailyDigestJob(boss: PgBoss, logger: Logger): Promise<void> {
  await boss.createQueue(DAILY_DIGEST_QUEUE, DAILY_DIGEST_QUEUE_OPTIONS);
  // createQueue leaves an existing queue as it is; this brings older ones up to date.
  await boss.updateQueue(DAILY_DIGEST_QUEUE, DAILY_DIGEST_QUEUE_OPTIONS);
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
