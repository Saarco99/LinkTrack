import "server-only";
import { and, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { pageWindow, type PageWindow } from "@/lib/pages";
import { db } from "@/server/db/client";
import { track, trackAsset } from "@/server/db/schema";
import type { TrackInput, TrackStatus } from "@/server/domain/tracks";
import { matchesWords } from "./contains";
import { takeOutOfAllPrivatePools } from "./private-pool-access";

export const TRACKS_PAGE_SIZE = 50;

export interface TrackSummary {
  id: string;
  title: string;
  version: string | null;
  status: TrackStatus;
  releaseDate: string | null;
  artworkUrl: string | null;
  assetCount: number;
  archivedAt: Date | null;
  isSample: boolean;
}

export interface TrackDetails {
  id: string;
  title: string;
  version: string | null;
  artistDisplay: string | null;
  bpm: number | null;
  musicalKey: string | null;
  genre: string | null;
  artworkUrl: string | null;
  status: TrackStatus;
  releaseDate: string | null;
  durationSeconds: number | null;
  highlightSeconds: number | null;
  notes: string | null;
  archivedAt: Date | null;
  isSample: boolean;
  /** Release day was set: status and date belong to it (domain/release-day.ts). */
  releaseDaySetAt: Date | null;
  /** When the track's pages turned into "Out now" pages. */
  releasedAt: Date | null;
}

/** Every column the form owns; blank fields clear the stored value. */
function columnsFrom(input: TrackInput) {
  return {
    title: input.title,
    version: input.version ?? null,
    artistDisplay: input.artistDisplay ?? null,
    bpm: input.bpm ?? null,
    musicalKey: input.musicalKey ?? null,
    genre: input.genre ?? null,
    artworkUrl: input.artworkUrl ?? null,
    status: input.status,
    releaseDate: input.releaseDate ?? null,
    durationSeconds: input.durationSeconds ?? null,
    highlightSeconds: input.highlightSeconds ?? null,
    notes: input.notes ?? null,
  };
}

export async function listTracks(
  workspaceId: string,
  options: { archived: boolean; query?: string; page?: number },
): Promise<{ tracks: TrackSummary[]; pages: PageWindow }> {
  const database = db();
  const listed = and(
    eq(track.workspaceId, workspaceId),
    options.archived ? isNotNull(track.archivedAt) : isNull(track.archivedAt),
    ...matchesWords(options.query, [track.title, track.version, track.artistDisplay]),
  );
  const pages = pageWindow(
    await database.$count(track, listed),
    options.page ?? 1,
    TRACKS_PAGE_SIZE,
  );
  const tracks = await database
    .select({
      id: track.id,
      title: track.title,
      version: track.version,
      status: track.status,
      releaseDate: track.releaseDate,
      artworkUrl: track.artworkUrl,
      archivedAt: track.archivedAt,
      isSample: track.isSample,
      assetCount: database.$count(
        trackAsset,
        and(eq(trackAsset.workspaceId, workspaceId), eq(trackAsset.trackId, track.id)),
      ),
    })
    .from(track)
    .where(listed)
    .orderBy(desc(track.updatedAt), desc(track.id))
    .limit(TRACKS_PAGE_SIZE)
    .offset(pages.offset);
  return { tracks, pages };
}

export async function getTrack(workspaceId: string, trackId: string): Promise<TrackDetails | null> {
  const [row] = await db()
    .select({
      id: track.id,
      title: track.title,
      version: track.version,
      artistDisplay: track.artistDisplay,
      bpm: track.bpm,
      musicalKey: track.musicalKey,
      genre: track.genre,
      artworkUrl: track.artworkUrl,
      status: track.status,
      releaseDate: track.releaseDate,
      durationSeconds: track.durationSeconds,
      highlightSeconds: track.highlightSeconds,
      notes: track.notes,
      archivedAt: track.archivedAt,
      isSample: track.isSample,
      releaseDaySetAt: track.releaseDaySetAt,
      releasedAt: track.releasedAt,
    })
    .from(track)
    .where(and(eq(track.workspaceId, workspaceId), eq(track.id, trackId)));
  return row ?? null;
}

export async function createTrack(workspaceId: string, input: TrackInput): Promise<{ id: string }> {
  const [row] = await db()
    .insert(track)
    .values({ workspaceId, ...columnsFrom(input) })
    .returning({ id: track.id });
  if (!row) throw new Error("track insert returned no row");
  return row;
}

/**
 * False when the track does not exist in this workspace. While release day
 * is set, its status and release date are release day's, so the details
 * form cannot turn an "Out now" page back or forward by accident.
 */
export async function updateTrack(
  workspaceId: string,
  trackId: string,
  input: TrackInput,
): Promise<boolean> {
  const columns = columnsFrom(input);
  const updated = await db()
    .update(track)
    .set({
      ...columns,
      status: sql`case when ${track.releaseDaySetAt} is null then ${columns.status}::track_status else ${track.status} end`,
      releaseDate: sql`case when ${track.releaseDaySetAt} is null then ${columns.releaseDate}::date else ${track.releaseDate} end`,
    })
    // Sample rows are read-only: removing the sample data must never take real work with it.
    .where(
      and(eq(track.workspaceId, workspaceId), eq(track.id, trackId), eq(track.isSample, false)),
    )
    .returning({ id: track.id });
  return updated.length > 0;
}

export async function setTrackArchived(
  workspaceId: string,
  trackId: string,
  archived: boolean,
): Promise<boolean> {
  return db().transaction(async (tx) => {
    const updated = await tx
      .update(track)
      .set({ archivedAt: archived ? new Date() : null })
      .where(and(eq(track.workspaceId, workspaceId), eq(track.id, trackId)))
      .returning({ id: track.id });
    if (archived && updated.length > 0) await takeOutOfAllPrivatePools(tx, workspaceId, trackId);
    return updated.length > 0;
  });
}

/** For a list that has only their ids. */
export async function titlesOfOwnTracks(
  workspaceId: string,
  trackIds: readonly string[],
): Promise<Map<string, string>> {
  if (trackIds.length === 0) return new Map();
  const rows = await db()
    .select({ id: track.id, title: track.title })
    .from(track)
    .where(and(eq(track.workspaceId, workspaceId), inArray(track.id, [...trackIds])));
  return new Map(rows.map(({ id, title }) => [id, title]));
}
