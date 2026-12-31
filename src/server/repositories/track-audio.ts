import "server-only";
import { and, asc, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import { poolClip, poolCopy, track, trackAudio, workspace } from "@/server/db/schema";
import {
  AUDIO_CONTENT_TYPES,
  audioFormatOf,
  type AudioFormat,
  type Waveform,
} from "@/server/domain/audio";
import { fitsStorage } from "@/server/domain/storage-limit";
import { packedKeyOf } from "@/server/storage/uploads";
import { removeAudioOf, type AudioRemoval } from "./audio-removal";
import type { Executor } from "./messages";
import { workspaceUploadBytes } from "./storage-usage";

export interface TrackAudioView {
  id: string;
  originalName: string;
  contentType: string;
  sizeBytes: number;
  durationMs: number | null;
  peaks: number[] | null;
  /** The lighter MP3 that is streamed instead, once the worker has made it. */
  streamSizeBytes: number | null;
  /** The worker could not make that MP3. */
  streamFailed: boolean;
}

export interface StoredTrackAudio extends TrackAudioView {
  storageKey: string;
  streamKey: string | null;
  /** When the FLAC was made that this WAV or AIFF is kept as. */
  packedAt: Date | null;
  /** When the upload itself was deleted, some time after that. */
  originalRemovedAt: Date | null;
}

const viewColumns = {
  id: trackAudio.id,
  originalName: trackAudio.originalName,
  contentType: trackAudio.contentType,
  sizeBytes: trackAudio.sizeBytes,
  durationMs: trackAudio.durationMs,
  peaks: trackAudio.peaks,
  streamSizeBytes: trackAudio.streamSizeBytes,
  streamFailed: sql<boolean>`${trackAudio.streamFailedAt} is not null`,
};

export async function getTrackAudio(
  workspaceId: string,
  trackId: string,
): Promise<StoredTrackAudio | null> {
  const [row] = await db()
    .select({
      ...viewColumns,
      storageKey: trackAudio.storageKey,
      streamKey: trackAudio.streamKey,
      packedAt: trackAudio.packedAt,
      originalRemovedAt: trackAudio.originalRemovedAt,
    })
    .from(trackAudio)
    .where(and(eq(trackAudio.workspaceId, workspaceId), eq(trackAudio.trackId, trackId)));
  return row ?? null;
}

/** Where an upload and its stream copy are stored, without the waveform. */
export type StoredStreamFile = Pick<
  StoredTrackAudio,
  "storageKey" | "streamKey" | "contentType" | "packedAt" | "originalRemovedAt"
>;

/**
 * Just what a player's request needs to find the file. Players send a request
 * for every start and seek, so the waveform (thousands of peaks) stays out.
 */
export async function getTrackStreamFile(
  workspaceId: string,
  trackId: string,
): Promise<StoredStreamFile | null> {
  const [row] = await db()
    .select({
      storageKey: trackAudio.storageKey,
      streamKey: trackAudio.streamKey,
      contentType: trackAudio.contentType,
      packedAt: trackAudio.packedAt,
      originalRemovedAt: trackAudio.originalRemovedAt,
    })
    .from(trackAudio)
    .where(and(eq(trackAudio.workspaceId, workspaceId), eq(trackAudio.trackId, trackId)));
  return row ?? null;
}

/** The uploaded audio of several tracks at once, for the tracks list. */
export async function listTrackAudio(
  workspaceId: string,
  trackIds: readonly string[],
): Promise<Map<string, TrackAudioView>> {
  if (trackIds.length === 0) return new Map();
  const rows = await db()
    .select({ ...viewColumns, trackId: trackAudio.trackId })
    .from(trackAudio)
    .where(
      and(eq(trackAudio.workspaceId, workspaceId), inArray(trackAudio.trackId, [...trackIds])),
    );
  return new Map(rows.map(({ trackId, ...view }) => [trackId, view]));
}

export async function trackExists(workspaceId: string, trackId: string): Promise<boolean> {
  const [row] = await db()
    .select({ id: track.id })
    .from(track)
    .where(and(eq(track.workspaceId, workspaceId), eq(track.id, trackId)));
  return row !== undefined;
}

/**
 * The files a row can have: the upload, its stream copy and the FLAC it is
 * kept as. The last one also when the row does not know of it yet: the worker
 * may be about to save it.
 */
function keysOf(row: { storageKey: string; streamKey: string | null } | undefined): string[] {
  if (!row) return [];
  return [row.storageKey, row.streamKey, packedKeyOf(row.storageKey)].filter((key) => key !== null);
}

/** What the pool made from an upload goes with it, at once. */
async function deletePoolFilesOf(tx: Executor, workspaceId: string, audioId: string) {
  const shorts = await tx
    .delete(poolClip)
    .where(and(eq(poolClip.workspaceId, workspaceId), eq(poolClip.audioId, audioId)))
    .returning({ key: poolClip.storageKey });
  const copies = await tx
    .delete(poolCopy)
    .where(and(eq(poolCopy.workspaceId, workspaceId), eq(poolCopy.audioId, audioId)))
    .returning({ key: poolCopy.storageKey });
  return [...shorts, ...copies].flatMap(({ key }) => (key === null ? [] : [key]));
}

/**
 * Records a new file for a track, replacing the old one. Returns the new row's
 * id and the old files' keys, which the caller deletes once this has committed.
 * "storage_full" when the file would take the workspace past its limit.
 */
export async function replaceTrackAudio(
  workspaceId: string,
  trackId: string,
  file: { storageKey: string; originalName: string; contentType: string; sizeBytes: number },
  limitBytes: number | null,
): Promise<{ id: string; replacedKeys: string[] } | "storage_full" | null> {
  return db().transaction(async (tx) => {
    // One upload at a time per workspace, so two at once cannot both fit
    // in the room that only one of them has.
    await tx
      .select({ id: workspace.id })
      .from(workspace)
      .where(eq(workspace.id, workspaceId))
      .for("update");
    const [owner] = await tx
      .select({ id: track.id })
      .from(track)
      .where(and(eq(track.workspaceId, workspaceId), eq(track.id, trackId)))
      .for("update");
    if (!owner) return null;
    const [current] = await tx
      .select({ sizeBytes: trackAudio.sizeBytes })
      .from(trackAudio)
      .where(and(eq(trackAudio.workspaceId, workspaceId), eq(trackAudio.trackId, trackId)));
    const fits = fitsStorage({
      limitBytes,
      usedBytes: await workspaceUploadBytes(workspaceId, tx),
      replacingBytes: current?.sizeBytes ?? 0,
      sizeBytes: file.sizeBytes,
    });
    if (!fits) return "storage_full";
    const [old] = await tx
      .delete(trackAudio)
      .where(and(eq(trackAudio.workspaceId, workspaceId), eq(trackAudio.trackId, trackId)))
      .returning({
        id: trackAudio.id,
        storageKey: trackAudio.storageKey,
        streamKey: trackAudio.streamKey,
      });
    const poolFiles = old ? await deletePoolFilesOf(tx, workspaceId, old.id) : [];
    const [row] = await tx
      .insert(trackAudio)
      .values({ workspaceId, trackId, ...file })
      .returning({ id: trackAudio.id });
    if (!row) throw new Error("track_audio insert returned nothing");
    return { id: row.id, replacedKeys: [...keysOf(old), ...poolFiles] };
  });
}

/** Saved only for the file it was computed from, so a late save never lands on a newer upload. */
export async function saveWaveform(
  workspaceId: string,
  trackId: string,
  audioId: string,
  waveform: Waveform,
): Promise<boolean> {
  const rows = await db()
    .update(trackAudio)
    .set({ peaks: waveform.peaks, durationMs: waveform.durationMs })
    .where(
      and(
        eq(trackAudio.workspaceId, workspaceId),
        eq(trackAudio.trackId, trackId),
        eq(trackAudio.id, audioId),
      ),
    )
    .returning({ id: trackAudio.id });
  return rows.length > 0;
}

/** Removes the row and returns its files' keys for the caller to delete (see `removeAudioOf`). */
export async function deleteTrackAudio(
  workspaceId: string,
  trackId: string,
  agreedPeople: number,
): Promise<AudioRemoval<string[]>> {
  return removeAudioOf(workspaceId, trackId, agreedPeople, async (tx) => {
    const [row] = await tx
      .delete(trackAudio)
      .where(and(eq(trackAudio.workspaceId, workspaceId), eq(trackAudio.trackId, trackId)))
      .returning({
        id: trackAudio.id,
        storageKey: trackAudio.storageKey,
        streamKey: trackAudio.streamKey,
      });
    return row ? [...keysOf(row), ...(await deletePoolFilesOf(tx, workspaceId, row.id))] : null;
  });
}

export interface StreamCopyWork {
  workspaceId: string;
  audioId: string;
  storageKey: string;
  format: AudioFormat;
}

const needsStreamCopy = (formats: readonly AudioFormat[]) =>
  and(
    inArray(
      trackAudio.contentType,
      formats.map((format) => AUDIO_CONTENT_TYPES[format]),
    ),
    isNull(trackAudio.streamKey),
    isNull(trackAudio.streamFailedAt),
  );

/**
 * The next upload of these formats, in any workspace, that has no stream copy
 * and has not failed to get one: AIFF first, since not even its artist can hear
 * it before its copy is there, then the oldest. For the worker, which makes one copy at
 * a time; every write after this is scoped to the row's workspace again.
 */
export async function nextStreamCopyWork(
  formats: readonly AudioFormat[],
): Promise<StreamCopyWork | null> {
  const [row] = await db()
    .select({
      workspaceId: trackAudio.workspaceId,
      audioId: trackAudio.id,
      storageKey: trackAudio.storageKey,
      contentType: trackAudio.contentType,
    })
    .from(trackAudio)
    .where(needsStreamCopy(formats))
    .orderBy(
      desc(eq(trackAudio.contentType, AUDIO_CONTENT_TYPES.aiff)),
      asc(trackAudio.createdAt),
      asc(trackAudio.id),
    )
    .limit(1);
  if (!row) return null;
  const { contentType, ...work } = row;
  return { ...work, format: audioFormatOf(contentType) };
}

/**
 * Marks every upload of these formats as failed, on a server without the
 * programs to unpack them, so that the artist is told instead of waiting.
 */
export async function failStreamCopies(formats: readonly AudioFormat[], at: Date): Promise<number> {
  if (formats.length === 0) return 0;
  const rows = await db()
    .update(trackAudio)
    .set({ streamFailedAt: at })
    .where(needsStreamCopy(formats))
    .returning({ id: trackAudio.id });
  return rows.length;
}

/**
 * Records a finished copy. False when the upload was removed or replaced while
 * the copy was made: the caller then deletes the copy, which nothing points to.
 * A waveform is saved with it only where the artist's browser sent none.
 */
export async function saveStreamCopy(
  workspaceId: string,
  audioId: string,
  copy: { streamKey: string; streamSizeBytes: number },
  waveform: Waveform | null = null,
): Promise<boolean> {
  const drawn = waveform && {
    peaks: sql`coalesce(${trackAudio.peaks}, ${JSON.stringify(waveform.peaks)}::jsonb)`,
    durationMs: sql`coalesce(${trackAudio.durationMs}, ${waveform.durationMs}::integer)`,
  };
  const rows = await db()
    .update(trackAudio)
    .set({ ...copy, ...drawn, streamFailedAt: null })
    .where(
      and(
        eq(trackAudio.workspaceId, workspaceId),
        eq(trackAudio.id, audioId),
        isNull(trackAudio.streamKey),
      ),
    )
    .returning({ id: trackAudio.id });
  return rows.length > 0;
}

/** Keeps the worker from trying the same file again and again. */
export async function markStreamCopyFailed(
  workspaceId: string,
  audioId: string,
  at: Date,
): Promise<void> {
  await db()
    .update(trackAudio)
    .set({ streamFailedAt: at })
    .where(and(eq(trackAudio.workspaceId, workspaceId), eq(trackAudio.id, audioId)));
}

/** Gives every failed file one more try, at worker start (after an update, say). */
export async function clearStreamCopyFailures(): Promise<number> {
  const rows = await db()
    .update(trackAudio)
    .set({ streamFailedAt: null })
    .where(isNotNull(trackAudio.streamFailedAt))
    .returning({ id: trackAudio.id });
  return rows.length;
}
