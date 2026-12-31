import "server-only";
import { and, asc, eq, isNull, notExists, sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import { poolClip, poolEntry, track, trackAudio } from "@/server/db/schema";
import type { ClipEncoder } from "@/server/audio/clip-encoder";
import { clipWindow } from "@/server/domain/pool-clip";
import { packedKeyOf, uploadPath } from "@/server/storage/uploads";
import { clipFits, isIn } from "./pool";
import { tendPoolFiles, type PoolFileKind, type PoolFileResult } from "./pool-files";

/*
 * The worker cuts the short of every track in the pool into a small file
 * (ADR-0008, section 2) and deletes it when the stay ends. Until the file is
 * there, or when it cannot be made, pool-sound.ts cuts the lighter copy.
 */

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

const shorts = (encoder: ClipEncoder): PoolFileKind<ClipWork> => ({
  name: "short",
  table: poolClip,
  next: nextClipWork,
  async write(work, output, signal) {
    const packedKey = work.originalRemovedAt === null ? null : packedKeyOf(work.storageKey);
    await encoder.encode({
      input: uploadPath(packedKey ?? work.storageKey),
      output,
      ...clipWindow(work.startSeconds, work.durationMs),
      signal,
    });
    return true;
  },
  // The artist may have chosen another start.
  stillFits: ({ startSeconds }) => eq(poolEntry.clipStartSeconds, startSeconds),
  insert: (tx, { workspaceId, entryId, audioId, startSeconds }, storageKey) =>
    tx.insert(poolClip).values({ workspaceId, entryId, audioId, startSeconds, storageKey }),
});

export function tendPoolClips(deps: {
  /** Null on a server without the programs. */
  encoder: ClipEncoder | null;
  signal?: AbortSignal;
  budgetMs?: number;
}): Promise<PoolFileResult> {
  const { encoder, signal, budgetMs = RUN_BUDGET_MS } = deps;
  return tendPoolFiles(poolClip, encoder && shorts(encoder), { signal, budgetMs });
}
