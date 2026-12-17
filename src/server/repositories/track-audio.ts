import "server-only";
import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/server/db/client";
import { track, trackAudio, workspace } from "@/server/db/schema";
import type { Waveform } from "@/server/domain/audio";
import { fitsStorage } from "@/server/domain/storage-limit";
import { workspaceUploadBytes } from "./storage-usage";

export interface TrackAudioView {
  id: string;
  originalName: string;
  contentType: string;
  sizeBytes: number;
  durationMs: number | null;
  peaks: number[] | null;
}

export interface StoredTrackAudio extends TrackAudioView {
  storageKey: string;
}

const viewColumns = {
  id: trackAudio.id,
  originalName: trackAudio.originalName,
  contentType: trackAudio.contentType,
  sizeBytes: trackAudio.sizeBytes,
  durationMs: trackAudio.durationMs,
  peaks: trackAudio.peaks,
};

export async function getTrackAudio(
  workspaceId: string,
  trackId: string,
): Promise<StoredTrackAudio | null> {
  const [row] = await db()
    .select({ ...viewColumns, storageKey: trackAudio.storageKey })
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
 * Records a new file for a track, replacing the old one. Returns the new row's
 * id and the old file's key, which the caller deletes once this has committed.
 * "storage_full" when the file would take the workspace past its limit.
 */
export async function replaceTrackAudio(
  workspaceId: string,
  trackId: string,
  file: { storageKey: string; originalName: string; contentType: string; sizeBytes: number },
  limitBytes: number | null,
): Promise<{ id: string; replacedKey: string | null } | "storage_full" | null> {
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
      .returning({ storageKey: trackAudio.storageKey });
    const [row] = await tx
      .insert(trackAudio)
      .values({ workspaceId, trackId, ...file })
      .returning({ id: trackAudio.id });
    if (!row) throw new Error("track_audio insert returned nothing");
    return { id: row.id, replacedKey: old?.storageKey ?? null };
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

/** Removes the row and returns the file's key for the caller to delete. */
export async function deleteTrackAudio(
  workspaceId: string,
  trackId: string,
): Promise<string | null> {
  const [row] = await db()
    .delete(trackAudio)
    .where(and(eq(trackAudio.workspaceId, workspaceId), eq(trackAudio.trackId, trackId)))
    .returning({ storageKey: trackAudio.storageKey });
  return row?.storageKey ?? null;
}
