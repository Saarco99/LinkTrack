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
  /** Listeners of the pool whose artist agreed to it, also for tracks that were put out by hand. */
  tellListeners: () => Promise<number>;
  now: () => Date;
  logger: Logger;
}

export async function runReleaseDaySweep(
  data: unknown,
  deps: ReleaseDayJobDeps,
): Promise<{ trigger: "schedule"; switched: number; told: number }> {
  const { trigger } = releaseDayJobData.parse(data ?? {});
  const switched = await deps.switchDue(deps.now());
  const told = await deps.tellListeners();
  const result = { trigger, switched, told };
  deps.logger.info("release day sweep completed", result);
  return result;
}
