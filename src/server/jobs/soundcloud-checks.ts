import type { Logger } from "@/lib/logger";

/*
 * Connect SoundCloud: every minute, the worker deletes results past their 12
 * hours and runs checks that are waiting, such as one whose web process was
 * restarted before it could start. One check at a time on the instance.
 */

export const SOUNDCLOUD_CHECK_QUEUE = "soundcloud.checks";
export const SOUNDCLOUD_CHECK_SCHEDULE = "* * * * *";
/** A sweep stops starting checks after this many, so one sweep stays short. */
export const SOUNDCLOUD_CHECKS_PER_SWEEP = 3;

export interface SoundCloudCheckSweepDeps {
  purge: () => Promise<number>;
  runNext: () => Promise<string | null>;
  logger: Logger;
}

export async function runSoundCloudCheckSweep(deps: SoundCloudCheckSweepDeps): Promise<void> {
  const purged = await deps.purge();
  const outcomes: string[] = [];
  for (let run = 0; run < SOUNDCLOUD_CHECKS_PER_SWEEP; run += 1) {
    const outcome = await deps.runNext();
    if (outcome === null) break;
    outcomes.push(outcome);
  }
  // Every minute, and nearly always with nothing to do: only work is logged.
  if (purged > 0 || outcomes.length > 0) {
    deps.logger.info("soundcloud checks", { purged, outcomes });
  }
}
