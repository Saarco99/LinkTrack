import { z } from "zod";
import type { Logger } from "@/lib/logger";
import type { DailyDigestDeliveryResult } from "@/server/domain/daily-digest";

export const DAILY_DIGEST_QUEUE = "system.daily-digest";
export const DAILY_DIGEST_SCHEDULE = "0 9 * * *";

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
  return result;
}
