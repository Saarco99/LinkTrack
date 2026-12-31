import "server-only";
import { mkdir, readdir, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { ProgramError } from "@/server/audio/programs";
import type { AudioFormat } from "@/server/domain/audio";
import { waveformSchema } from "@/server/domain/waveform";
import type { StreamEncoder } from "@/server/audio/stream-encoder";
import {
  failStreamCopies,
  markStreamCopyFailed,
  nextStreamCopyWork,
  saveStreamCopy,
  type StreamCopyWork,
} from "@/server/repositories/track-audio";
import { newStorageKey, uploadPath } from "@/server/storage/uploads";

/*
 * The worker makes the lighter MP3 that listening pages stream instead of an
 * uploaded WAV, FLAC or AIFF, one file at a time (the hosted server has two
 * cores). Until it is there, or when making it fails, a WAV or FLAC is
 * streamed itself; an AIFF, which many browsers cannot play, is not.
 */

const log = logger.child({ component: "stream-copies" });

/** A half-made copy carries this ending until it is complete. */
export const ENCODING_SUFFIX = ".encoding";
/** Longer than one copy may take, so a copy still being made is never removed. */
const LEFTOVER_AGE_MS = 60 * 60 * 1000;
/** One run's share of time; the next run, a minute later, goes on with the rest. */
const RUN_BUDGET_MS = 30 * 60 * 1000;

/** What a copy is made of only where the programs to unpack it are there. */
const PACKED_FORMATS: readonly AudioFormat[] = ["flac", "aiff"];

export interface StreamCopyDeps {
  /** Null on a server without LAME. */
  encoder: StreamEncoder | null;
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

async function makeStreamCopy(
  work: StreamCopyWork,
  encoder: StreamEncoder,
  deps: StreamCopyDeps,
): Promise<Outcome> {
  const key = newStorageKey(work.workspaceId, "mp3");
  const output = uploadPath(key, deps.root);
  const partial = `${output}${ENCODING_SUFFIX}`;
  try {
    await mkdir(path.dirname(output), { recursive: true });
    const drawn = await encoder.encode({
      input: uploadPath(work.storageKey, deps.root),
      format: work.format,
      output: partial,
      signal: deps.signal,
    });
    const { size } = await stat(partial);
    if (size === 0) throw new ProgramError("failed");
    await rename(partial, output);
    const copy = { streamKey: key, streamSizeBytes: size };
    // A file can hold sound that has no loudness, such as numbers that are none.
    const waveform = waveformSchema.safeParse(drawn).data ?? null;
    if (await saveStreamCopy(work.workspaceId, work.audioId, copy, waveform)) return "made";
    // Removed or replaced while the copy was made: nothing points to it.
    await rm(output, { force: true });
    return "gone";
  } catch (error) {
    await rm(partial, { force: true });
    await rm(output, { force: true });
    if (deps.signal?.aborted) return "stopped";
    await markStreamCopyFailed(work.workspaceId, work.audioId, deps.now?.() ?? new Date());
    log.warn("could not make a stream copy", {
      format: work.format,
      reason: reasonOf(error),
    });
    return "failed";
  }
}

/**
 * Makes the copies still missing, until done or out of time. What this server
 * has no programs for is marked as failed, so that the artist is told.
 */
export async function makeStreamCopies(
  deps: StreamCopyDeps,
): Promise<{ made: number; failed: number }> {
  const now = deps.now ?? (() => new Date());
  const startedAt = now().getTime();
  const budgetMs = deps.budgetMs ?? RUN_BUDGET_MS;
  const { encoder } = deps;
  const missing = PACKED_FORMATS.filter((format) => !encoder?.formats.includes(format));
  const result = { made: 0, failed: await failStreamCopies(missing, now()) };
  if (encoder === null) return result;
  while (!deps.signal?.aborted && now().getTime() - startedAt < budgetMs) {
    const work = await nextStreamCopyWork(encoder.formats);
    if (work === null) break;
    const outcome = await makeStreamCopy(work, encoder, deps);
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
