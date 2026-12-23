import "server-only";
import { randomUUID } from "node:crypto";
import type { JobWithMetadata, PgBoss } from "pg-boss";
import { logger } from "@/lib/logger";
import { REQUEST_TIMEOUT_MS } from "@/lib/request-timeout";
import { MarkingError, type MarkingTool } from "@/server/audio/marking-tool";
import { findShortMarks } from "@/server/audio/short-marks";
import { audioLimits } from "@/server/domain/audio";
import {
  CHECKS_PER_HOUR,
  HEARTBEAT_SECONDS,
  HOLD_SECONDS,
  KEEP_RESULT_MS,
  REFUSED,
  checkOfJob,
  unknownLeakCheck,
  type LeakCheck,
  type LeakCheckError,
  type LeakCheckOutput,
  type LeakJob,
  type LeakMatch,
  type LeakStartError,
} from "@/server/domain/leaks/checks";
import { sniffLeakFormat } from "@/server/domain/leaks/marking";
import { jobQueue } from "@/server/jobs/client";
import {
  LEAK_CHECK_QUEUE,
  leakCheckJobData,
  type LeakCheckJobData,
} from "@/server/jobs/leak-checks";
import {
  findMarkMatches,
  findShortMarkMatches,
  listMarkPlans,
  readWatermarkKey,
  type MarkMatch,
} from "@/server/repositories/download-marks";
import { readFileBytes, saveStream } from "@/server/storage/files";
import { leakFiles } from "@/server/storage/leak-files";
import { markedCopies } from "@/server/storage/marked-copies";
import { markingToolFor, type MarkingDeps } from "./marked-downloads";
import { cleanFileName } from "./track-audio";

const log = logger.child({ component: "leak-checks" });

const HOUR_MS = 60 * 60 * 1000;
/** A file without a check may still be on its way: no upload takes longer. */
const UPLOAD_MAX_MS = REQUEST_TIMEOUT_MS;
const PURGE_BATCH = 500;

interface QueueDeps {
  /** The queue client; the web app's own by default. */
  boss?: PgBoss;
  now?: Date;
}

/** Before the worker first started there is no queue to send to or read. */
function queueIsMissing(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const { code, message } = error as { code?: unknown; message?: unknown };
  return (
    code === "PGBOSS_QUEUE_NOT_FOUND" ||
    (typeof message === "string" && /pg-boss is not installed|requires migrations/.test(message))
  );
}

async function queueOf(deps: QueueDeps): Promise<PgBoss | null> {
  try {
    return deps.boss ?? (await jobQueue());
  } catch (error) {
    if (queueIsMissing(error)) return null;
    throw error;
  }
}

const isMissingFile = (error: unknown) =>
  typeof error === "object" && error !== null && (error as { code?: unknown }).code === "ENOENT";

const dateOf = (value: Date | string | null | undefined) =>
  value === null || value === undefined ? null : new Date(value);

/** A job of this workspace as the rules read it, or null for anything else. */
function leakJobOf(job: JobWithMetadata<unknown>, workspaceId: string): LeakJob | null {
  const data = leakCheckJobData.safeParse(job.data);
  if (!data.success || data.data.workspaceId !== workspaceId) return null;
  return {
    id: job.id,
    state: job.state,
    fileName: data.data.fileName,
    uploaded: data.data.uploaded,
    output: job.output,
    createdOn: dateOf(job.createdOn) ?? new Date(0),
    startAfter: dateOf(job.startAfter) ?? new Date(0),
    startedOn: dateOf(job.startedOn),
    heartbeatOn: dateOf(job.heartbeatOn),
    completedOn: dateOf(job.completedOn),
  };
}

/** The workspace's checks, newest first. */
async function workspaceJobs(
  boss: PgBoss,
  workspaceId: string,
  options: { id?: string; limit: number },
): Promise<LeakJob[]> {
  try {
    const jobs = await boss.findJobs<unknown>(LEAK_CHECK_QUEUE, {
      where: { singletonKey: workspaceId, ...(options.id ? { id: options.id } : {}) },
      orderBy: { createdOn: "desc" },
      limit: options.limit,
    });
    return jobs.flatMap((job) => leakJobOf(job, workspaceId) ?? []);
  } catch (error) {
    if (queueIsMissing(error)) return [];
    throw error;
  }
}

/**
 * The workspace's check `id`, or its latest when `id` is null. A check this
 * workspace does not have, or no longer has, is shown as interrupted, so a
 * page that asks for it stops asking.
 */
export async function leakCheck(
  workspaceId: string,
  id: string | null,
  deps: QueueDeps = {},
): Promise<LeakCheck | null> {
  const boss = await queueOf(deps);
  const now = deps.now ?? new Date();
  // Refused files are no checks to show, and an hour holds at most this many.
  const jobs = boss
    ? await workspaceJobs(boss, workspaceId, {
        id: id ?? undefined,
        limit: id === null ? CHECKS_PER_HOUR + 1 : 1,
      })
    : [];
  const check = jobs.map((job) => checkOfJob(job, now)?.check).find((found) => found) ?? null;
  return check ?? (id === null ? null : unknownLeakCheck(id));
}

/**
 * Settles the workspace's checks that can never end by itself, with the
 * answer their page was shown, so they do not keep its one place.
 */
async function settleLostChecks(boss: PgBoss, workspaceId: string, now: Date): Promise<void> {
  const jobs = await workspaceJobs(boss, workspaceId, { limit: CHECKS_PER_HOUR + 1 });
  for (const job of jobs.filter(({ completedOn }) => completedOn === null)) {
    const lost = checkOfJob(job, now)?.lost ?? null;
    if (lost === null) continue;
    await boss.complete(LEAK_CHECK_QUEUE, job.id, lost, { includeQueued: true });
    await leakFiles().remove(job.id);
  }
}

/** Checks of the workspace begun in the hour before `now`, refused files included. */
async function checksInLastHour(boss: PgBoss, workspaceId: string, now: Date): Promise<number> {
  const jobs = await workspaceJobs(boss, workspaceId, { limit: CHECKS_PER_HOUR + 1 });
  return jobs.filter(({ createdOn }) => now.getTime() - createdOn.getTime() < HOUR_MS).length;
}

/**
 * Takes a file the artist found online and queues the search for the worker,
 * because it takes a minute or more. The check is queued before the file
 * arrives, so the queue gives the workspace its one place before any byte is
 * stored: two uploads at once, in one web process or two, cannot both pass.
 * The worker waits until the whole file is saved. The file is deleted
 * whatever happens: here when it is refused, by the worker once it was
 * checked, or at the worker's sweep when this process stopped halfway.
 */
export async function startLeakCheck(
  workspaceId: string,
  input: {
    fileName: string | null;
    body: ReadableStream<Uint8Array> | null;
    /** From Content-Length, to refuse a large file before it arrives. */
    declaredBytes: number | null;
  },
  deps: MarkingDeps &
    QueueDeps & {
      /** How often the start is pushed back while the file arrives; tests shorten it. */
      holdEveryMs?: number;
    } = {},
): Promise<{ ok: true; check: LeakCheck } | { ok: false; error: LeakStartError }> {
  const tool = await markingToolFor(deps);
  if (tool === null) return { ok: false, error: "not_available" };
  if (input.body === null) return { ok: false, error: "empty" };
  if ((input.declaredBytes ?? 0) > audioLimits.maxBytes) return { ok: false, error: "too_large" };
  const boss = await queueOf(deps);
  if (boss === null) return { ok: false, error: "not_available" };
  const now = deps.now ?? new Date();
  await settleLostChecks(boss, workspaceId, now);

  const id = randomUUID();
  const fileName = cleanFileName(input.fileName);
  const data: LeakCheckJobData = { workspaceId, fileName, uploaded: false };
  let held: string | null;
  try {
    held = await boss.send(LEAK_CHECK_QUEUE, data, {
      id,
      singletonKey: workspaceId,
      startAfter: HOLD_SECONDS,
    });
  } catch (error) {
    // A new web app beside a worker that has not made the queue yet, as in a deploy.
    if (queueIsMissing(error)) return { ok: false, error: "not_available" };
    throw error;
  }
  if (held === null) return { ok: false, error: "running" };
  if ((await checksInLastHour(boss, workspaceId, now)) > CHECKS_PER_HOUR) {
    await boss.deleteJob(LEAK_CHECK_QUEUE, id);
    return { ok: false, error: "too_many" };
  }

  const files = leakFiles();
  // A slow upload keeps the check's place; a stopped process lets it go.
  // One push-back at a time, kept so the release can wait for it.
  let holding: Promise<void> | null = null;
  const hold = setInterval(
    () => {
      holding ??= boss
        .update(LEAK_CHECK_QUEUE, undefined, { id, startAfter: HOLD_SECONDS })
        .then(
          () => undefined,
          (error: unknown) => log.error("could not hold the place of a leak check", { error }),
        )
        .finally(() => {
          holding = null;
        });
    },
    deps.holdEveryMs ?? HEARTBEAT_SECONDS * 1000,
  );
  // Released to the worker, or given up by the queue meanwhile: no longer refused here.
  let handedOver = false;
  let released = false;
  try {
    if (!(await markedCopies().makeRoom(input.declaredBytes ?? audioLimits.maxBytes, new Date()))) {
      return { ok: false, error: "storage_full" };
    }
    const file = await files.create(id);
    const saved = await saveStream(input.body, file, audioLimits.maxBytes);
    if (!saved.ok) return saved;
    const head = await readFileBytes(file, 0, 12).catch((error: unknown) => {
      if (isMissingFile(error)) return null;
      throw error;
    });
    if (head === null) {
      // The place lapsed while the file arrived, and the worker deleted the file.
      await boss.complete(
        LEAK_CHECK_QUEUE,
        id,
        { state: "failed", error: "interrupted" },
        {
          includeQueued: true,
        },
      );
      handedOver = true;
      return { ok: true, check: { ...unknownLeakCheck(id), fileName } };
    }
    if (sniffLeakFormat(head) === null) return { ok: false, error: "not_audio" };
    clearInterval(hold);
    // A push-back that lands after the release would hold the worker off for 90 s.
    await holding;
    const release = await boss.update(
      LEAK_CHECK_QUEUE,
      { ...data, uploaded: true },
      { id, startAfter: 0 },
    );
    handedOver = true;
    released = release.updated > 0;
    // The place was given up while the file arrived, so this check has no answer to come.
    if (!released) return { ok: true, check: { ...unknownLeakCheck(id), fileName } };
    return { ok: true, check: { id, fileName, state: "checking" } };
  } finally {
    clearInterval(hold);
    if (!handedOver) {
      await boss
        .complete(LEAK_CHECK_QUEUE, id, REFUSED, { includeQueued: true })
        .catch((error: unknown) => log.error("could not end a refused leak check", { error }));
    }
    if (!released) await files.remove(id);
  }
}

const matchOf = (match: MarkMatch): LeakMatch => ({
  ...match,
  firstDownloadedAt: match.firstDownloadedAt?.toISOString() ?? null,
});

/** In the worker: searches the file of check `id`, then deletes it, whatever happened. */
export async function checkLeakedFile(
  workspaceId: string,
  id: string,
  deps: MarkingDeps & { signal?: AbortSignal } = {},
): Promise<LeakCheckOutput> {
  const files = leakFiles();
  try {
    const tool = await markingToolFor(deps);
    if (tool === null) {
      log.error("the worker has no marking programs, so it cannot check leaked files");
      return { state: "failed", error: "failed" };
    }
    const matches = await search(workspaceId, files.path(id), tool, deps.signal);
    return { state: "done", matches: matches.map(matchOf) };
  } catch (error) {
    return { state: "failed", error: failureOf(error, deps.signal) };
  } finally {
    await files.remove(id).catch((error: unknown) => {
      log.error("could not delete a checked file", { error });
    });
  }
}

/**
 * Three searches, the quickest first, until one names someone in this
 * workspace. The mark that runs from start to end, which copies from before
 * 2026-12-20 have, is read from a whole track in seconds. Short marks take
 * from seconds to about a minute, as each place where a track fits is tried.
 * Last, the search that also finds a changed speed, which takes about three
 * times as long as the first. Only a stored mark is a match.
 */
async function search(
  workspaceId: string,
  file: string,
  tool: MarkingTool,
  signal?: AbortSignal,
): Promise<MarkMatch[]> {
  const key = await readWatermarkKey(workspaceId);
  // Nothing was ever marked here, so no file can carry this workspace's mark.
  if (key === null) return [];
  const long = async (detectSpeed: boolean) =>
    findMarkMatches(workspaceId, await tool.find({ input: file, key, detectSpeed }));
  const searches = [
    () => long(false),
    async () =>
      findShortMarks(
        tool,
        { input: file, key, plans: await listMarkPlans(workspaceId), files: markedCopies() },
        ({ trackId }, marks) => findShortMarkMatches(workspaceId, trackId, marks),
      ),
    () => long(true),
  ];
  for (const next of searches) {
    // The queue gave the check up (it ran out of time): no use going on.
    signal?.throwIfAborted();
    const matches = await next();
    if (matches.length > 0) return matches;
  }
  return [];
}

function failureOf(error: unknown, signal?: AbortSignal): LeakCheckError {
  if (signal?.aborted) return "took_too_long";
  if (error instanceof MarkingError) {
    return error.reason === "timeout" ? "took_too_long" : "unreadable";
  }
  log.error("a leak check broke", { error });
  return "failed";
}

/** In the worker: deletes every result an hour after its check ended. */
export async function purgeLeakChecks(boss: PgBoss, now: Date = new Date()): Promise<number> {
  let purged = 0;
  for (;;) {
    // Oldest end first; only checks that ended are listed.
    const ended = await boss.findJobs(LEAK_CHECK_QUEUE, {
      orderBy: { completedOn: "asc" },
      limit: PURGE_BATCH,
    });
    const old = ended
      .filter(({ completedOn }) => {
        const at = dateOf(completedOn);
        return at !== null && now.getTime() - at.getTime() > KEEP_RESULT_MS;
      })
      .map(({ id }) => id);
    if (old.length > 0) await boss.deleteJob(LEAK_CHECK_QUEUE, old);
    purged += old.length;
    if (old.length < PURGE_BATCH) return purged;
  }
}

/**
 * In the worker: deletes the files no check needs, such as one a stopped
 * worker or web process left behind. A file whose check waits or runs stays;
 * one without a check yet may still be arriving, so it stays for as long as
 * an upload may take.
 */
export async function removeLeftoverLeakFiles(
  boss: PgBoss,
  now: Date = new Date(),
): Promise<number> {
  const files = leakFiles();
  let removed = 0;
  for (const file of await files.list()) {
    const recent = now.getTime() - file.modifiedAt.getTime() <= UPLOAD_MAX_MS;
    const [job] = file.checkId
      ? await boss.findJobs(LEAK_CHECK_QUEUE, { id: file.checkId, limit: 1 })
      : [];
    const needed = job ? job.completedOn === null : recent;
    if (needed) continue;
    await files.remove(file.name);
    removed += 1;
  }
  return removed;
}
