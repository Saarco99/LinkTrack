import { z } from "zod";
import type { Logger } from "@/lib/logger";
import {
  HEARTBEAT_SECONDS,
  KEEP_RESULT_MS,
  MAX_RUN_SECONDS,
  MAX_WAIT_MS,
  type LeakCheckOutput,
} from "@/server/domain/leaks/checks";

/*
 * Find the leak: the web app saves the dropped file and queues the check; the
 * worker searches it, stores the answer as the job's output and deletes the
 * file. A restart of either loses nothing but the run in progress, and the
 * page is then told the check was interrupted.
 */

export const LEAK_CHECK_QUEUE = "leaks.check";
export const LEAK_CHECK_QUEUE_OPTIONS = {
  // At most one check waiting or running per workspace (the job's
  // singletonKey), whichever web process queued it.
  policy: "exclusive",
  // The file is deleted after the first try, so there is nothing to retry.
  retryLimit: 0,
  expireInSeconds: MAX_RUN_SECONDS,
  // A worker killed mid-check is noticed in a minute or two.
  heartbeatSeconds: HEARTBEAT_SECONDS,
  // A backstop only: pg-boss deletes once a day, the sweep below every minute.
  deleteAfterSeconds: KEEP_RESULT_MS / 1000,
  retentionSeconds: (MAX_WAIT_MS + KEEP_RESULT_MS) / 1000,
} as const;

/** Deletes results past their hour and files no check needs. */
export const LEAK_SWEEP_QUEUE = "leaks.sweep";
export const LEAK_SWEEP_SCHEDULE = "* * * * *";

export const leakCheckJobData = z.object({
  workspaceId: z.uuid(),
  fileName: z.string().max(255).nullable(),
  /**
   * The check is queued before its file arrives, so that two uploads at once
   * cannot both pass the limits. It is set once the whole file is saved.
   */
  uploaded: z.boolean(),
});
export type LeakCheckJobData = z.infer<typeof leakCheckJobData>;

export interface LeakCheckJobDeps {
  /** Searches the file of check `id` and deletes it, whatever happens. */
  check: (workspaceId: string, id: string, signal: AbortSignal) => Promise<LeakCheckOutput>;
  /** Deletes the file of check `id` without a search. */
  discard: (id: string) => Promise<void>;
  now: () => Date;
  logger: Logger;
}

/** Runs one check. Every way it ends is an answer, so pg-boss stores no error. */
export async function runLeakCheck(
  job: { id: string; data: unknown; startAfter: Date; signal: AbortSignal },
  deps: LeakCheckJobDeps,
): Promise<LeakCheckOutput> {
  const data = leakCheckJobData.safeParse(job.data);
  if (!data.success) {
    deps.logger.error("a leak check had data it cannot use", { jobId: job.id });
    await deps.discard(job.id);
    return { state: "failed", error: "failed" };
  }
  // The web process that took the file stopped before all of it had arrived.
  if (!data.data.uploaded) {
    await deps.discard(job.id);
    return { state: "failed", error: "interrupted" };
  }
  // The page already said "busy" for it, so it must not turn into an answer now.
  if (deps.now().getTime() - job.startAfter.getTime() > MAX_WAIT_MS) {
    await deps.discard(job.id);
    return { state: "failed", error: "busy" };
  }
  return deps.check(data.data.workspaceId, job.id, job.signal);
}

export async function runLeakSweep(deps: {
  purge: (now: Date) => Promise<number>;
  removeFiles: (now: Date) => Promise<number>;
  now: () => Date;
  logger: Logger;
}): Promise<void> {
  const now = deps.now();
  const results = await deps.purge(now);
  const files = await deps.removeFiles(now);
  // Every minute, and nearly always with nothing to do: only work is logged.
  if (results > 0 || files > 0) deps.logger.info("leak checks cleaned up", { results, files });
}
