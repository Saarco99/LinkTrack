import { z } from "zod";

/*
 * A leak check runs in the worker as a job of the queue, so it outlives a
 * restart or a deploy of the web app, and every web process sees the same
 * check. These rules turn what the queue holds into what the artist is told.
 */

/** Results name people, so they are kept for an hour after the check ends. */
export const KEEP_RESULT_MS = 60 * 60 * 1000;
/** A check that waited this long for the worker ends as "busy", as before. */
export const MAX_WAIT_MS = 20 * 60 * 1000;
export const CHECKS_PER_HOUR = 10;
/** The worker says it still has the check twice as often as this. */
export const HEARTBEAT_SECONDS = 30;
/**
 * Three searches with a 10-minute limit on each program, plus room. With the
 * longest wait this stays under the hour after which a file without a check
 * counts as left behind.
 */
export const MAX_RUN_SECONDS = 40 * 60;
/** Silence for this long means the worker that had the check is gone. */
const LOST_AFTER_MS = 3 * HEARTBEAT_SECONDS * 1000;
/**
 * While a file arrives, its check waits in the queue with a start this far
 * ahead, moved on every HEARTBEAT_SECONDS by the web process that takes the
 * file. A start that comes means that process is gone.
 */
export const HOLD_SECONDS = LOST_AFTER_MS / 1000;

export type LeakStartError =
  "not_available" | "running" | "too_many" | "empty" | "too_large" | "not_audio" | "storage_full";

export const LEAK_CHECK_ERRORS = [
  "unreadable",
  "took_too_long",
  "busy",
  "failed",
  "interrupted",
] as const;
export type LeakCheckError = (typeof LEAK_CHECK_ERRORS)[number];

/** A copy the file came from, as the worker stores it and the page gets it. */
export const leakMatchSchema = z.object({
  trackId: z.string(),
  trackTitle: z.string(),
  trackVersion: z.string().nullable(),
  /** Null when the contact is no longer known. */
  recipientName: z.string().nullable(),
  contactId: z.string().nullable(),
  firstDownloadedAt: z.iso.datetime().nullable(),
  /** Downloaded from the person's catalog page, not from a campaign. */
  fromCatalog: z.boolean(),
  /** Downloaded in the track pool, by a listener. An older worker does not say so. */
  fromPool: z.boolean().default(false),
});
export type LeakMatch = z.infer<typeof leakMatchSchema>;

/** The worker's answer, kept as the job's output. */
export const leakCheckOutputSchema = z.discriminatedUnion("state", [
  /** No matches is an answer too: no mark of this workspace is in the file. */
  z.object({ state: z.literal("done"), matches: z.array(leakMatchSchema) }),
  z.object({ state: z.literal("failed"), error: z.enum(LEAK_CHECK_ERRORS) }),
]);
export type LeakCheckOutput = z.infer<typeof leakCheckOutputSchema>;

/**
 * The end of a check whose file was refused once it had arrived, or never
 * did. It is no answer to show, but it counts toward the hour, as before.
 */
export const REFUSED = { state: "refused" } as const;
const refusedSchema = z.object({ state: z.literal("refused") });

/** A check as the artist sees it. The name is unknown for a check nobody knows. */
export type LeakCheck = { id: string; fileName: string | null } & (
  { state: "checking" } | LeakCheckOutput
);

/** What the queue holds about one check. */
export interface LeakJob {
  id: string;
  state: "created" | "retry" | "active" | "completed" | "cancelled" | "failed";
  fileName: string | null;
  /** False while the file is still on its way. */
  uploaded: boolean;
  output: unknown;
  createdOn: Date;
  /** When the queue may hand the check to a worker. */
  startAfter: Date;
  startedOn: Date | null;
  heartbeatOn: Date | null;
  completedOn: Date | null;
}

const failed = (error: LeakCheckError): LeakCheckOutput => ({ state: "failed", error });

/** The answer for a check id this workspace does not have. */
export const unknownLeakCheck = (id: string): LeakCheck => ({
  id,
  fileName: null,
  ...failed("interrupted"),
});

const ranTooLong = (job: LeakJob, until: Date) =>
  job.startedOn !== null && until.getTime() - job.startedOn.getTime() >= MAX_RUN_SECONDS * 1000;

/** Why a job still open can never end by itself, or null while it can. */
function lostReason(job: LeakJob, now: Date): LeakCheckOutput | null {
  const since = (date: Date | null) => now.getTime() - (date ?? job.createdOn).getTime();
  if (job.state === "created" || job.state === "retry") {
    // The web process that took the file stopped holding its place. The start
    // was set by the database's clock, so a web clock a little ahead gets room.
    if (!job.uploaded) {
      return since(job.startAfter) > HEARTBEAT_SECONDS * 1000 ? failed("interrupted") : null;
    }
    // An upload may take long; the wait for a worker starts once it ended.
    return since(job.startAfter) > MAX_WAIT_MS ? failed("busy") : null;
  }
  // What the worker answers itself once its programs reach their limit.
  if (ranTooLong(job, now)) return failed("took_too_long");
  return since(job.heartbeatOn ?? job.startedOn) > LOST_AFTER_MS ? failed("interrupted") : null;
}

/**
 * The check a job stands for, or null once its result is past keeping, or
 * for a refused file.
 * `lost` is set for an open job that can never end by itself: a worker that
 * went away, or none that took the check in time. It is then shown as
 * ended, and settled with that answer before the workspace starts another.
 */
export function checkOfJob(
  job: LeakJob,
  now: Date,
): { check: LeakCheck; lost: LeakCheckOutput | null } | null {
  const base = { id: job.id, fileName: job.fileName };
  if (job.completedOn !== null) {
    if (now.getTime() - job.completedOn.getTime() > KEEP_RESULT_MS) return null;
    if (refusedSchema.safeParse(job.output).success) return null;
    const output = leakCheckOutputSchema.safeParse(job.output);
    if (job.state === "completed" && output.success) {
      return { check: { ...base, ...output.data }, lost: null };
    }
    // Failed or cancelled by the queue: the check ran out of time, or the worker died.
    const ended = ranTooLong(job, job.completedOn)
      ? failed("took_too_long")
      : failed("interrupted");
    return { check: { ...base, ...ended }, lost: null };
  }
  const lost = lostReason(job, now);
  return { check: lost ? { ...base, ...lost } : { ...base, state: "checking" }, lost };
}
