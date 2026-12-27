import { z } from "zod";
import type { Logger } from "@/lib/logger";
import type { DailyDigestDeliveryResult } from "@/server/domain/daily-digest";

export const DAILY_DIGEST_QUEUE = "system.daily-digest";
/**
 * Every hour, because 9:00 comes at another moment in every time zone. Where
 * clocks differ from UTC by a half or quarter hour, the digest goes at the
 * first run after 9:00, such as 9:30 in India.
 */
export const DAILY_DIGEST_SCHEDULE = "0 * * * *";

/**
 * Retries after a transient SMTP failure: 10 to 20 minutes later, then
 * another 20 to 40, so they are done before the next hourly run tries again.
 * Digests already sent are claimed and skipped.
 */
export const DAILY_DIGEST_QUEUE_OPTIONS = {
  retryLimit: 2,
  retryDelay: 10 * 60,
  retryBackoff: true,
  retryDelayMax: 60 * 60,
} as const;

/** Thrown so pg-boss retries the run; only the digests that failed go out again. */
export class DailyDigestRetryError extends Error {
  constructor(readonly retryable: number) {
    super(`${retryable} daily digest(s) failed and will be retried`);
    this.name = "DailyDigestRetryError";
  }
}

export const dailyDigestJobData = z.object({
  trigger: z.literal("schedule").default("schedule"),
});
export type DailyDigestJobData = z.input<typeof dailyDigestJobData>;

export interface DailyDigestJobDeps {
  send: (now: Date) => Promise<DailyDigestDeliveryResult>;
  now: () => Date;
  logger: Logger;
}

export async function runDailyDigest(
  data: unknown,
  deps: DailyDigestJobDeps,
): Promise<{ trigger: "schedule" } & DailyDigestDeliveryResult> {
  const { trigger } = dailyDigestJobData.parse(data ?? {});
  const result = { trigger, ...(await deps.send(deps.now())) };
  deps.logger.info("daily digest run completed", result);
  if (result.retryable > 0) throw new DailyDigestRetryError(result.retryable);
  return result;
}
