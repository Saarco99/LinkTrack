import "server-only";
import { mkdir, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { and, asc, eq, inArray, isNull, notExists, sql } from "drizzle-orm";
import { logger } from "@/lib/logger";
import { db } from "@/server/db/client";
import { poolClip, poolEntry, track, trackAudio, workspace } from "@/server/db/schema";
import type { ClipEncoder } from "@/server/audio/clip-encoder";
import { ProgramError } from "@/server/audio/programs";
import { clipWindow } from "@/server/domain/pool-clip";
import { deleteUpload, newStorageKey, packedKeyOf, uploadPath } from "@/server/storage/uploads";
import { clipFits, isIn } from "./pool";
import { ENCODING_SUFFIX } from "./stream-copies";

/*
 * The worker cuts the short of every track in the pool into a small file
 * (ADR-0008, section 2) and deletes it when the stay ends. Until the file is
 * there, or when it cannot be made, the feed plays the lighter copy instead.
 */

const log = logger.child({ component: "pool-clips" });

/** One run's share of time; uploads that wait for their copy come after it. */
const RUN_BUDGET_MS = 5 * 60 * 1000;

async function nextClipWork() {
  const [row] = await db()
    .select({
      workspaceId: poolEntry.workspaceId,
      entryId: poolEntry.id,
      startSeconds: poolEntry.clipStartSeconds,
      audioId: trackAudio.id,
      durationMs: trackAudio.durationMs,
      storageKey: trackAudio.storageKey,
      originalRemovedAt: trackAudio.originalRemovedAt,
    })
    .from(poolEntry)
    .innerJoin(
      track,
      and(eq(track.workspaceId, poolEntry.workspaceId), eq(track.id, poolEntry.trackId)),
    )
    .innerJoin(
      trackAudio,
      and(eq(trackAudio.workspaceId, track.workspaceId), eq(trackAudio.trackId, track.id)),
    )
    .where(
      and(
        isIn,
        isNull(track.archivedAt),
        notExists(
          db()
            .select({ one: sql`1` })
            .from(poolClip)
            .where(clipFits),
        ),
      ),
    )
    .orderBy(asc(poolEntry.startsAt), asc(poolEntry.id))
    .limit(1);
  return row ?? null;
}
type ClipWork = NonNullable<Awaited<ReturnType<typeof nextClipWork>>>;

/**
 * Puts the part in place of the one before, unless the stay ended, the artist
 * chose another start or the file went meanwhile. Gives the file nothing
 * points to any more. `storageKey` is null when it could not be made.
 */
async function saveClip(work: ClipWork, storageKey: string | null): Promise<string | null> {
  const { workspaceId, entryId, audioId, startSeconds } = work;
  return db().transaction(async (tx) => {
    // The workspace first and then the upload, as a new upload does, so that
    // the two never wait for each other. The insert below needs both anyway.
    await tx
      .select({ id: workspace.id })
      .from(workspace)
      .where(eq(workspace.id, workspaceId))
      .for("key share");
    const [upload] = await tx
      .select({ id: trackAudio.id })
      .from(trackAudio)
      .where(and(eq(trackAudio.workspaceId, workspaceId), eq(trackAudio.id, audioId)))
      .for("key share");
    const [stay] = await tx
      .select({ id: poolEntry.id })
      .from(poolEntry)
      .where(
        and(
          eq(poolEntry.workspaceId, workspaceId),
          eq(poolEntry.id, entryId),
          eq(poolEntry.clipStartSeconds, startSeconds),
          isIn,
        ),
      )
      .for("no key update");
    if (!upload || !stay) return storageKey;
    const [old] = await tx
      .delete(poolClip)
      .where(and(eq(poolClip.workspaceId, workspaceId), eq(poolClip.entryId, entryId)))
      .returning({ storageKey: poolClip.storageKey });
    await tx.insert(poolClip).values({ workspaceId, entryId, audioId, startSeconds, storageKey });
    return old?.storageKey ?? null;
  });
}

/** A file that stays behind only costs its room, so it never stops the rest. */
async function deleteFiles(keys: readonly (string | null)[]): Promise<void> {
  for (const key of keys) {
    if (key === null) continue;
    try {
      await deleteUpload(key);
    } catch {
      log.warn("could not delete the file of a short");
    }
  }
}

async function makeClip(
  work: ClipWork,
  encoder: ClipEncoder,
  signal: AbortSignal | undefined,
): Promise<"made" | "failed" | "stopped"> {
  const key = newStorageKey(work.workspaceId, "mp3");
  const output = uploadPath(key);
  const partial = `${output}${ENCODING_SUFFIX}`;
  const packedKey = work.originalRemovedAt === null ? null : packedKeyOf(work.storageKey);
  let unused: string | null;
  try {
    await mkdir(path.dirname(output), { recursive: true });
    await encoder.encode({
      input: uploadPath(packedKey ?? work.storageKey),
      output: partial,
      ...clipWindow(work.startSeconds, work.durationMs),
      signal,
    });
    if ((await stat(partial)).size === 0) throw new ProgramError("failed");
    await rename(partial, output);
    unused = await saveClip(work, key);
  } catch (error) {
    await rm(partial, { force: true });
    await rm(output, { force: true });
    if (signal?.aborted) return "stopped";
    const reason = error instanceof ProgramError ? error.reason : "error";
    log.warn("could not cut the short of a track", { reason });
    // Only the programs can say that this file cannot be cut. Anything else,
    // such as a database that was away, is tried again at the next run.
    if (!(error instanceof ProgramError)) return "stopped";
    await deleteFiles([await saveClip(work, null)]);
    return "failed";
  }
  await deleteFiles([unused]);
  return "made";
}

/** Deletes the parts of stays that are over, and of uploads that are gone. */
async function removeOldClips(): Promise<number> {
  const rows = await db()
    .delete(poolClip)
    .where(
      notExists(
        db()
          .select({ one: sql`1` })
          .from(poolEntry)
          .innerJoin(trackAudio, eq(trackAudio.trackId, poolEntry.trackId))
          .where(
            and(eq(poolEntry.id, poolClip.entryId), eq(trackAudio.id, poolClip.audioId), isIn),
          ),
      ),
    )
    .returning({ storageKey: poolClip.storageKey });
  await deleteFiles(rows.map(({ storageKey }) => storageKey));
  return rows.length;
}

/** Makes what is missing and deletes what is over, one after the other. */
export async function tendPoolClips(deps: {
  /** Null on a server without the programs. */
  encoder: ClipEncoder | null;
  signal?: AbortSignal;
  budgetMs?: number;
}): Promise<{ made: number; failed: number; removed: number }> {
  const { encoder, signal, budgetMs = RUN_BUDGET_MS } = deps;
  const result = { made: 0, failed: 0, removed: await removeOldClips() };
  const endsAt = Date.now() + budgetMs;
  while (encoder !== null && !signal?.aborted && Date.now() < endsAt) {
    const work = await nextClipWork();
    if (work === null) break;
    const outcome = await makeClip(work, encoder, signal);
    if (outcome === "stopped") break;
    result[outcome] += 1;
  }
  return result;
}

async function isMissing(storageKey: string): Promise<boolean> {
  try {
    await stat(uploadPath(storageKey));
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT";
  }
}

/**
 * At worker start: gives every part that could not be made one more try, and
 * makes those again whose file is gone, as after a restored backup.
 */
export async function forgetFailedClips(): Promise<number> {
  const rows = await db()
    .select({ version: poolClip.version, storageKey: poolClip.storageKey })
    .from(poolClip);
  const again: string[] = [];
  for (const { version, storageKey } of rows) {
    if (storageKey === null || (await isMissing(storageKey))) again.push(version);
  }
  if (again.length > 0) await db().delete(poolClip).where(inArray(poolClip.version, again));
  return again.length;
}
