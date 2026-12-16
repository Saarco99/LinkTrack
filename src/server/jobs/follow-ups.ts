import { z } from "zod";
import type { Logger } from "@/lib/logger";

export const FOLLOW_UP_DRAFT_QUEUE = "campaign.follow-ups.draft";
export const FOLLOW_UP_DRAFT_SCHEDULE = "*/5 * * * *";

const followUpDraftJobData = z.object({
  trigger: z.literal("schedule").default("schedule"),
});

export interface FollowUpDraftJobDeps {
  createDrafts: (now: Date) => Promise<number>;
  now: () => Date;
  logger: Logger;
}

export async function runFollowUpDraftSweep(
  data: unknown,
  deps: FollowUpDraftJobDeps,
): Promise<{ trigger: "schedule"; created: number }> {
  const { trigger } = followUpDraftJobData.parse(data ?? {});
  const created = await deps.createDrafts(deps.now());
  const result = { trigger, created };
  deps.logger.info("follow-up draft sweep completed", result);
  return result;
}
