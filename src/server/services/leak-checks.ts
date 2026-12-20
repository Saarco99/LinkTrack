import "server-only";
import { randomUUID } from "node:crypto";
import { logger } from "@/lib/logger";
import { processState } from "@/lib/process-state";
import { createRateLimiter, type RateLimiter } from "@/lib/rate-limit";
import { createRunLimit, NoFreePlaceError, type RunLimit } from "@/lib/run-limit";
import { MarkingError, type MarkingTool } from "@/server/audio/marking-tool";
import { findShortMarks } from "@/server/audio/short-marks";
import { audioLimits } from "@/server/domain/audio";
import { sniffLeakFormat } from "@/server/domain/leaks/marking";
import {
  findMarkMatches,
  findShortMarkMatches,
  listMarkPlans,
  readWatermarkKey,
  type MarkMatch,
} from "@/server/repositories/download-marks";
import { readFileBytes, saveStream } from "@/server/storage/files";
import { markedCopies } from "@/server/storage/marked-copies";
import { markingToolFor, type MarkingDeps } from "./marked-downloads";
import { cleanFileName } from "./track-audio";

const log = logger.child({ component: "leak-checks" });

const CHECKS_PER_HOUR = { limit: 10, windowMs: 60 * 60 * 1000 };
/** A check keeps one core busy for a minute or more, so only one runs at a time. */
const RUNS_AT_ONCE = 1;
const MAX_WAIT_MS = 20 * 60 * 1000;
/** Results name people, so they are kept in memory only, and not for long. */
const KEEP_RESULT_MS = 60 * 60 * 1000;

export type LeakStartError =
  "not_available" | "running" | "too_many" | "empty" | "too_large" | "not_audio" | "storage_full";

export type LeakCheckError = "unreadable" | "took_too_long" | "busy" | "failed";

export type LeakCheck = { id: string; fileName: string } & (
  | { state: "checking" }
  /** No matches is an answer too: no mark of this workspace is in the file. */
  | { state: "done"; matches: MarkMatch[] }
  | { state: "failed"; error: LeakCheckError }
);

interface LeakCheckState {
  /** Workspaces with a file on its way or a check running. */
  running: Set<string>;
  /** The latest check of each workspace. */
  checks: Map<string, { check: LeakCheck; endedAt: number | null }>;
  perHour: RateLimiter;
  runs: RunLimit;
}

const state = () =>
  processState<LeakCheckState>("leak-checks", () => ({
    running: new Set(),
    checks: new Map(),
    perHour: createRateLimiter(CHECKS_PER_HOUR),
    runs: createRunLimit(RUNS_AT_ONCE, { maxWaitMs: MAX_WAIT_MS }),
  }));

function forgetOldResults(now: number): void {
  const { checks } = state();
  for (const [workspaceId, { endedAt }] of checks) {
    if (endedAt !== null && now - endedAt > KEEP_RESULT_MS) checks.delete(workspaceId);
  }
}

/** The workspace's latest check, or null when there is none to show. */
export function latestLeakCheck(workspaceId: string): LeakCheck | null {
  forgetOldResults(Date.now());
  return state().checks.get(workspaceId)?.check ?? null;
}

/**
 * Takes a file the artist found online and looks for a mark in the background,
 * because that takes a minute or more. The file is deleted whatever happens.
 */
export async function startLeakCheck(
  workspaceId: string,
  input: {
    fileName: string | null;
    body: ReadableStream<Uint8Array> | null;
    /** From Content-Length, to refuse a large file before it arrives. */
    declaredBytes: number | null;
  },
  deps: MarkingDeps = {},
): Promise<{ ok: true; check: LeakCheck } | { ok: false; error: LeakStartError }> {
  const tool = await markingToolFor(deps);
  if (tool === null) return { ok: false, error: "not_available" };
  if (input.body === null) return { ok: false, error: "empty" };
  if ((input.declaredBytes ?? 0) > audioLimits.maxBytes) return { ok: false, error: "too_large" };
  const { running, checks, perHour, runs } = state();
  if (running.has(workspaceId)) return { ok: false, error: "running" };
  running.add(workspaceId);

  const store = markedCopies();
  let file: string | null = null;
  let started = false;
  try {
    if (!perHour.hit(workspaceId).allowed) return { ok: false, error: "too_many" };
    if (!(await store.makeRoom(input.declaredBytes ?? audioLimits.maxBytes, new Date()))) {
      return { ok: false, error: "storage_full" };
    }
    file = await store.newWorkFile();
    const saved = await saveStream(input.body, file, audioLimits.maxBytes);
    if (!saved.ok) return saved;
    if (sniffLeakFormat(await readFileBytes(file, 0, 12)) === null) {
      return { ok: false, error: "not_audio" };
    }

    const base = { id: randomUUID(), fileName: cleanFileName(input.fileName) };
    const check: LeakCheck = { ...base, state: "checking" };
    checks.set(workspaceId, { check, endedAt: null });
    const leaked = file;
    started = true;
    void runs
      .run(() => search(workspaceId, leaked, tool))
      .then<LeakCheck, LeakCheck>(
        (matches) => ({ ...base, state: "done", matches }),
        (error: unknown) => ({ ...base, state: "failed", error: failureOf(error) }),
      )
      .then(async (ended) => {
        await store.discard(leaked).catch((error: unknown) => {
          log.error("could not delete a checked file", { error });
        });
        running.delete(workspaceId);
        checks.set(workspaceId, { check: ended, endedAt: Date.now() });
      });
    return { ok: true, check };
  } finally {
    if (!started) {
      if (file !== null) await store.discard(file);
      running.delete(workspaceId);
    }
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
async function search(workspaceId: string, file: string, tool: MarkingTool): Promise<MarkMatch[]> {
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
    const matches = await next();
    if (matches.length > 0) return matches;
  }
  return [];
}

function failureOf(error: unknown): LeakCheckError {
  if (error instanceof NoFreePlaceError) return "busy";
  if (error instanceof MarkingError) {
    return error.reason === "timeout" ? "took_too_long" : "unreadable";
  }
  log.error("a leak check broke", { error });
  return "failed";
}
