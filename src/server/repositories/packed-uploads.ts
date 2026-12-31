import "server-only";
import { and, asc, eq, inArray, isNotNull, isNull, lt, sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import { trackAudio } from "@/server/db/schema";
import { AUDIO_CONTENT_TYPES, audioLimits } from "@/server/domain/audio";

/** Which uploads the worker keeps as FLAC. Writes are scoped to the row's workspace. */

export interface PackWork {
  workspaceId: string;
  audioId: string;
  storageKey: string;
  sizeBytes: number;
}

const oneUpload = (workspaceId: string, audioId: string) =>
  and(eq(trackAudio.workspaceId, workspaceId), eq(trackAudio.id, audioId));

/**
 * The oldest WAV or AIFF, in any workspace, uploaded before `uploadedBefore`
 * and not packed yet. Only with a stream copy: until then the upload itself is
 * what the artist hears, and what the copy is made from. And only with a waveform of
 * today's kind (domain/audio, isLegacyWaveform): the artist's browser draws a
 * missing or older one from the upload, and may not be able to from a FLAC.
 */
export async function nextPackWork(uploadedBefore: Date): Promise<PackWork | null> {
  const [row] = await db()
    .select({
      workspaceId: trackAudio.workspaceId,
      audioId: trackAudio.id,
      storageKey: trackAudio.storageKey,
      sizeBytes: trackAudio.sizeBytes,
    })
    .from(trackAudio)
    .where(
      and(
        inArray(trackAudio.contentType, [AUDIO_CONTENT_TYPES.wav, AUDIO_CONTENT_TYPES.aiff]),
        isNotNull(trackAudio.streamKey),
        sql`jsonb_array_length(${trackAudio.peaks}) = ${audioLimits.peaks}`,
        isNull(trackAudio.packedAt),
        isNull(trackAudio.packFailedAt),
        lt(trackAudio.createdAt, uploadedBefore),
      ),
    )
    .orderBy(asc(trackAudio.createdAt), asc(trackAudio.id))
    .limit(1);
  return row ?? null;
}

/** False when the upload was removed or replaced while it was packed. */
export async function savePacked(
  workspaceId: string,
  audioId: string,
  packed: { packedSizeBytes: number; packedAt: Date },
): Promise<boolean> {
  const rows = await db()
    .update(trackAudio)
    .set(packed)
    .where(oneUpload(workspaceId, audioId))
    .returning({ id: trackAudio.id });
  return rows.length > 0;
}

/** Keeps the worker from trying the same file again and again. */
export async function markPackFailed(
  workspaceId: string,
  audioId: string,
  at: Date,
): Promise<void> {
  await db().update(trackAudio).set({ packFailedAt: at }).where(oneUpload(workspaceId, audioId));
}

export interface PackedOriginal {
  workspaceId: string;
  audioId: string;
  storageKey: string;
  packedSizeBytes: number | null;
}

/** Uploads packed before `packedBefore` whose own file is still there. */
export function listPackedOriginals(packedBefore: Date): Promise<PackedOriginal[]> {
  return db()
    .select({
      workspaceId: trackAudio.workspaceId,
      audioId: trackAudio.id,
      storageKey: trackAudio.storageKey,
      packedSizeBytes: trackAudio.packedSizeBytes,
    })
    .from(trackAudio)
    .where(and(lt(trackAudio.packedAt, packedBefore), isNull(trackAudio.originalRemovedAt)));
}

export async function markOriginalRemoved(
  workspaceId: string,
  audioId: string,
  at: Date,
): Promise<void> {
  await db()
    .update(trackAudio)
    .set({ originalRemovedAt: at })
    .where(oneUpload(workspaceId, audioId));
}

/** Goes back to the upload, which is still there, and leaves it at that. */
export async function forgetPacked(workspaceId: string, audioId: string): Promise<void> {
  await db()
    .update(trackAudio)
    .set({ packedAt: null, packedSizeBytes: null, packFailedAt: new Date() })
    .where(and(oneUpload(workspaceId, audioId), isNull(trackAudio.originalRemovedAt)));
}
