import "server-only";
import { and, asc, eq, isNull, notExists, sql } from "drizzle-orm";
import { mp3Kbits } from "@/server/audio/mp3-part";
import { ProgramError } from "@/server/audio/programs";
import { POOL_KBITS, type StreamEncoder } from "@/server/audio/stream-encoder";
import { db } from "@/server/db/client";
import { poolCopy, poolEntry, track, trackAudio } from "@/server/db/schema";
import { audioFormatOf } from "@/server/domain/audio";
import { hasPlayableFile } from "@/server/repositories/playable-file";
import { packedKeyOf, uploadPath } from "@/server/storage/uploads";
import { copyFits, isIn } from "./pool";
import { isMissing, tendPoolFiles, type PoolFileKind, type PoolFileResult } from "./pool-files";

/*
 * The worker makes a lighter MP3 of every track in the pool (ADR-0008, section
 * 8), from the upload, and deletes it when the stay ends. Until it is there, or
 * when it cannot be made, the pool plays the file that listening pages have.
 */

/** One run's share of time. New uploads wait for it, and these tracks can be heard already. */
const RUN_BUDGET_MS = 2 * 60 * 1000;

async function nextCopyWork() {
  const [row] = await db()
    .select({
      workspaceId: poolEntry.workspaceId,
      entryId: poolEntry.id,
      audioId: trackAudio.id,
      contentType: trackAudio.contentType,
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
        hasPlayableFile,
        notExists(
          db()
            .select({ one: sql`1` })
            .from(poolCopy)
            .where(copyFits),
        ),
      ),
    )
    .orderBy(asc(poolEntry.startsAt), asc(poolEntry.id))
    .limit(1);
  return row ?? null;
}
type CopyWork = NonNullable<Awaited<ReturnType<typeof nextCopyWork>>>;

const copies = (encoder: StreamEncoder): PoolFileKind<CopyWork> => ({
  name: "full track",
  table: poolCopy,
  next: nextCopyWork,
  async write({ storageKey, contentType, originalRemovedAt }, output, signal) {
    const packedKey = originalRemovedAt === null ? null : packedKeyOf(storageKey);
    const input = uploadPath(packedKey ?? storageKey);
    // Else it would be asked for again every minute, before all the others.
    if (await isMissing(input)) throw new ProgramError("failed");
    const format = packedKey === null ? audioFormatOf(contentType) : "flac";
    // Packed again, it would lose sound and win nothing.
    if (format === "mp3" && Math.round((await mp3Kbits(input)) ?? 0) <= POOL_KBITS) return false;
    await encoder.encode({ input, format, output, signal });
    return true;
  },
  insert: (tx, { workspaceId, entryId, audioId }, storageKey) =>
    tx.insert(poolCopy).values({ workspaceId, entryId, audioId, storageKey }),
});

export function tendPoolCopies(deps: {
  /** Of `POOL_KBITS`; null on a server without LAME. */
  encoder: StreamEncoder | null;
  signal?: AbortSignal;
  budgetMs?: number;
}): Promise<PoolFileResult> {
  const { encoder, signal, budgetMs = RUN_BUDGET_MS } = deps;
  return tendPoolFiles(poolCopy, encoder && copies(encoder), { signal, budgetMs });
}
