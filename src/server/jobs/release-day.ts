import { z } from "zod";
import type { Logger } from "@/lib/logger";

export const RELEASE_DAY_QUEUE = "tracks.release-day.switch";
/**
 * Tracks set ahead turn out within five minutes of the start of their
 * release date in the artist's time zone. The switch itself is idempotent,
 * so a late or repeated run changes nothing twice.
 */
export const RELEASE_DAY_SCHEDULE = "*/5 * * * *";

const releaseDayJobData = z.object({
  trigger: z.literal("schedule").default("schedule"),
});

export interface ReleaseDayJobDeps {
  switchDue: (now: Date) => Promise<number>;
  now: () => Date;
  logger: Logger;
}

export async function runReleaseDaySweep(
  data: unknown,
  deps: ReleaseDayJobDeps,
): Promise<{ trigger: "schedule"; switched: number }> {
  const { trigger } = releaseDayJobData.parse(data ?? {});
  const switched = await deps.switchDue(deps.now());
  const result = { trigger, switched };
  deps.logger.info("release day sweep completed", result);
  return result;
}
