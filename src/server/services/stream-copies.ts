import "server-only";
import { mkdir, readdir, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { ProgramError } from "@/server/audio/programs";
import type { StreamEncoder } from "@/server/audio/stream-encoder";
import {
  markStreamCopyFailed,
  nextStreamCopyWork,
  saveStreamCopy,
  type StreamCopyWork,
} from "@/server/repositories/track-audio";
import { newStorageKey, uploadPath } from "@/server/storage/uploads";

/*
 * The worker makes the lighter MP3 that listening pages stream instead of an
 * uploaded WAV, one file at a time (the hosted server has two cores). Until it
 * is there, or when making it fails, the original is streamed.
 */

const log = logger.child({ component: "stream-copies" });

/** A half-made copy carries this ending until it is complete. */
const ENCODING_SUFFIX = ".encoding";
/** Longer than one copy may take, so a copy still being made is never removed. */
const LEFTOVER_AGE_MS = 60 * 60 * 1000;
/** One run's share of time; the next run, a minute later, goes on with the rest. */
const RUN_BUDGET_MS = 30 * 60 * 1000;

export interface StreamCopyDeps {
  encoder: StreamEncoder;
  now?: () => Date;
  budgetMs?: number;
  /** Aborted when the worker stops: the copy being made is dropped, not failed. */
  signal?: AbortSignal;
  root?: string;
}

type Outcome = "made" | "failed" | "gone" | "stopped";

/** What may be logged about a failure: never a path, a key or a name. */
function reasonOf(error: unknown): string {
  if (error instanceof ProgramError) return error.reason;
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : "error";
}

async function makeStreamCopy(work: StreamCopyWork, deps: StreamCopyDeps): Promise<Outcome> {
  const key = newStorageKey(work.workspaceId, "mp3");
  const output = uploadPath(key, deps.root);
  const partial = `${output}${ENCODING_SUFFIX}`;
  try {
    await mkdir(path.dirname(output), { recursive: true });
    await deps.encoder.encode({
      input: uploadPath(work.storageKey, deps.root),
      output: partial,
      signal: deps.signal,
    });
    const { size } = await stat(partial);
    if (size === 0) throw new ProgramError("failed");
    await rename(partial, output);
    const copy = { streamKey: key, streamSizeBytes: size };
    if (await saveStreamCopy(work.workspaceId, work.audioId, copy)) return "made";
    // Removed or replaced while the copy was made: nothing points to it.
    await rm(output, { force: true });
    return "gone";
  } catch (error) {
    await rm(partial, { force: true });
    await rm(output, { force: true });
    if (deps.signal?.aborted) return "stopped";
    await markStreamCopyFailed(work.workspaceId, work.audioId, deps.now?.() ?? new Date());
    log.warn("could not make a stream copy; the original is streamed", {
      reason: reasonOf(error),
    });
    return "failed";
  }
}

/** Makes the copies still missing, oldest upload first, until done or out of time. */
export async function makeStreamCopies(
  deps: StreamCopyDeps,
): Promise<{ made: number; failed: number }> {
  const now = deps.now ?? (() => new Date());
  const startedAt = now().getTime();
  const budgetMs = deps.budgetMs ?? RUN_BUDGET_MS;
  const result = { made: 0, failed: 0 };
  while (!deps.signal?.aborted && now().getTime() - startedAt < budgetMs) {
    const work = await nextStreamCopyWork();
    if (work === null) break;
    const outcome = await makeStreamCopy(work, deps);
    if (outcome === "made") result.made += 1;
    if (outcome === "failed") result.failed += 1;
    if (outcome === "stopped") break;
  }
  return result;
}

/** Half-made copies a crash or a hard stop left behind, deleted at worker start. */
export async function removeLeftoverEncodings(
  root: string = env().UPLOADS_DIR,
  now: Date = new Date(),
): Promise<number> {
  const top = path.resolve(root);
  let removed = 0;
  for (const folder of await readdir(top, { withFileTypes: true }).catch(() => [])) {
    if (!folder.isDirectory()) continue;
    const dir = path.join(top, folder.name);
    for (const name of await readdir(dir).catch(() => [])) {
      if (!name.endsWith(ENCODING_SUFFIX)) continue;
      const file = path.join(dir, name);
      const info = await stat(file).catch(() => null);
      if (!info || now.getTime() - info.mtimeMs <= LEFTOVER_AGE_MS) continue;
      await rm(file, { force: true });
      removed += 1;
    }
  }
  return removed;
}
