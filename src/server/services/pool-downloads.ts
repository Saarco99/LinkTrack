import "server-only";
import { and, count, desc, eq, gte, inArray, lt, max, sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import {
  artistProfile,
  downloadMark,
  listenerProfile,
  poolChat,
  poolChatBlock,
  poolDownload,
  poolEntry,
  poolMessage,
  track,
  trackAudio,
  user,
} from "@/server/db/schema";
import { audioFormatOf } from "@/server/domain/audio";
import { markedFormatOf } from "@/server/domain/leaks/marking";
import type { ListenerRole } from "@/server/domain/listener-profile";
import {
  DOWNLOAD_MONTHS,
  downloadAccess,
  downloadState,
  type DownloadOffer,
  type DownloadState,
} from "@/server/domain/pool-download";
import type { FullTrackAccess } from "@/server/domain/pool-full-track";
import { poolBlockReason } from "./listeners";
import {
  sendCopy,
  startCopy,
  type CopyRequest,
  type DownloadsOf,
  type Executor,
} from "./listener-copies";
import { marksAreOn, type MarkingDeps } from "./marked-downloads";
import { canBeHeard } from "./pool";
import { isShutOut } from "./pool-chats";
import { isOwn } from "./pool-results";

/*
 * Downloads in the track pool (ADR-0008 section 6). The rules are in
 * domain/pool-download.ts; questions for a download are messages and live in
 * pool-chats.ts. A download is always one listener's own copy, marked like
 * those of private links.
 */

/** What stands between a listener and these tracks, of the ones that can be heard now. */
async function factsOf(reader: Executor, userId: string, entryIds: readonly string[]) {
  const rows = await reader
    .select({
      entryId: poolEntry.id,
      workspaceId: poolEntry.workspaceId,
      downloads: poolEntry.downloads,
      downloadFile: poolEntry.downloadFile,
      contentType: trackAudio.contentType,
      own: isOwn(userId),
      blocked: sql<boolean>`num_nonnulls(${poolChat.artistBlockedAt}, ${poolChat.listenerBlockedAt}) > 0
        or exists (select 1 from ${poolChatBlock}
          where ${poolChatBlock.workspaceId} = ${poolEntry.workspaceId}
            and ${poolChatBlock.userId} = ${userId})`,
      askedIn: poolMessage.id,
      allowedAt: poolMessage.allowedAt,
      details: {
        trackId: track.id,
        title: track.title,
        version: track.version,
        artist: sql<string | null>`coalesce(${track.artistDisplay}, ${artistProfile.displayName})`,
        bpm: track.bpm,
        musicalKey: track.musicalKey,
        genre: track.genre,
      },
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
    .leftJoin(artistProfile, eq(artistProfile.workspaceId, poolEntry.workspaceId))
    .leftJoin(
      poolChat,
      and(eq(poolChat.workspaceId, poolEntry.workspaceId), eq(poolChat.listenerUserId, userId)),
    )
    .leftJoin(
      poolMessage,
      and(
        eq(poolMessage.chatId, poolChat.id),
        eq(poolMessage.entryId, poolEntry.id),
        poolMessage.asksDownload,
      ),
    )
    .where(and(inArray(poolEntry.id, [...entryIds]), canBeHeard));
  return rows.map(({ askedIn, allowedAt, ...row }) => ({
    ...row,
    state: downloadState({
      ...row,
      question: askedIn === null ? null : { allowed: allowedAt !== null },
    }),
  }));
}

export interface PoolDownloadOffer extends DownloadOffer {
  state: DownloadState;
}

/** What the feed offers this listener on each of these tracks. A track without an entry offers nothing. */
export async function downloadOffers(
  userId: string,
  entryIds: readonly string[],
  deps: MarkingDeps = {},
): Promise<Map<string, PoolDownloadOffer>> {
  if (entryIds.length === 0) return new Map();
  const [rows, marked] = await Promise.all([factsOf(db(), userId, entryIds), marksAreOn(deps)]);
  return new Map(
    rows.flatMap(({ entryId, state, downloadFile, contentType }) => {
      if (state === null) return [];
      const file = downloadFile === "mp3" ? "mp3" : audioFormatOf(contentType);
      const format = marked ? markedFormatOf(file) : file;
      return [[entryId, { state, format, marked }] as const];
    }),
  );
}

const startOfToday = sql`date_trunc('day', now() at time zone 'utc') at time zone 'utc'`;

async function accessOf(reader: Executor, userId: string): Promise<FullTrackAccess | null> {
  const [listener] = await reader
    .select({ signedUpAt: user.createdAt, promiseVersion: listenerProfile.promiseVersion })
    .from(listenerProfile)
    .innerJoin(user, eq(user.id, listenerProfile.userId))
    .where(eq(listenerProfile.userId, userId));
  if (!listener) return null;
  const [today] = await reader
    .select({ downloads: count() })
    .from(poolDownload)
    .where(and(eq(poolDownload.userId, userId), gte(poolDownload.downloadedAt, startOfToday)));
  return downloadAccess({ ...listener, downloadsToday: today?.downloads ?? 0 }, new Date());
}

/** The track, when this listener may download it right now. */
async function openDownload(reader: Executor, userId: string, entryId: string) {
  const [found] = await factsOf(reader, userId, [entryId]);
  return found?.state === "open" ? found : null;
}

/**
 * Why a download did not start, for the page: about the listener's own
 * account, or null when this track gives them none.
 */
export async function readDownloadAccess(
  userId: string,
  entryId: string,
): Promise<FullTrackAccess | null> {
  return (await openDownload(db(), userId, entryId)) && accessOf(db(), userId);
}

const downloads: DownloadsOf = {
  find: openDownload,
  mayStart: async (reader, userId) => (await accessOf(reader, userId))?.state === "open",
  isShutOut: async (userId) => (await poolBlockReason(userId)) !== null,
  count: async (tx, { workspaceId, userId, id }) => {
    await tx.insert(poolDownload).values({ workspaceId, entryId: id, userId });
  },
  path: (entryId) => `/pool/tracks/${entryId}/download`,
  page: (entryId) => `/pool?track=${entryId}`,
};

export const startPoolDownload = (
  { entryId, ...input }: { userId: string; entryId: string; signal?: AbortSignal },
  deps?: MarkingDeps,
) => startCopy(downloads, { ...input, id: entryId }, deps);

export const sendPoolDownload = (
  { entryId, ...input }: Omit<CopyRequest, "id"> & { entryId: string },
  deps?: MarkingDeps,
) => sendCopy(downloads, { ...input, id: entryId }, deps);

interface Person {
  userId: string;
  name: string;
  role: ListenerRole;
  /** Their chat with the artist, when there is one. */
  chatId: string | null;
}
export interface TrackDownloads {
  /** The newest question first. */
  asked: (Person & { at: Date; answer: "allowed" | "declined" | null })[];
  /** Each person once, the last download first. */
  downloaded: (Person & { at: Date; times: number })[];
  /** People who downloaded it and have left the pool since. */
  left: number;
}

/** More than anybody reads on one page. */
export const PEOPLE_SHOWN = 100;

/** Who asked for the newest stay of a track, and who downloaded it, for its artist. */
export async function trackDownloads(
  workspaceId: string,
  trackId: string,
): Promise<TrackDownloads> {
  const [stay] = await db()
    .select({ id: poolEntry.id, left: poolEntry.goneDownloaders })
    .from(poolEntry)
    .where(and(eq(poolEntry.workspaceId, workspaceId), eq(poolEntry.trackId, trackId)))
    .orderBy(desc(poolEntry.startsAt), desc(poolEntry.createdAt))
    .limit(1);
  if (!stay) return { asked: [], downloaded: [], left: 0 };
  const person = {
    userId: listenerProfile.userId,
    name: listenerProfile.publicName,
    role: listenerProfile.role,
    chatId: poolChat.id,
  };
  const last = max(poolDownload.downloadedAt);
  const [asked, downloaded] = await Promise.all([
    db()
      .select({
        ...person,
        at: poolMessage.createdAt,
        allowedAt: poolMessage.allowedAt,
        declinedAt: poolMessage.declinedAt,
      })
      .from(poolMessage)
      .innerJoin(poolChat, eq(poolChat.id, poolMessage.chatId))
      .innerJoin(listenerProfile, eq(listenerProfile.userId, poolChat.listenerUserId))
      .innerJoin(user, eq(user.id, poolChat.listenerUserId))
      .where(
        and(
          eq(poolMessage.workspaceId, workspaceId),
          sql`not ${isShutOut}`,
          eq(poolMessage.entryId, stay.id),
          poolMessage.asksDownload,
        ),
      )
      .orderBy(desc(poolMessage.createdAt), poolMessage.id)
      .limit(PEOPLE_SHOWN),
    db()
      .select({ ...person, at: last, times: count() })
      .from(poolDownload)
      .innerJoin(listenerProfile, eq(listenerProfile.userId, poolDownload.userId))
      .leftJoin(
        poolChat,
        and(
          eq(poolChat.workspaceId, poolDownload.workspaceId),
          eq(poolChat.listenerUserId, poolDownload.userId),
        ),
      )
      .where(and(eq(poolDownload.workspaceId, workspaceId), eq(poolDownload.entryId, stay.id)))
      .groupBy(listenerProfile.userId, poolChat.id)
      .orderBy(desc(last), listenerProfile.userId)
      .limit(PEOPLE_SHOWN),
  ]);
  return {
    asked: asked.map(({ allowedAt, declinedAt, ...one }) => ({
      ...one,
      answer: allowedAt ? "allowed" : declinedAt ? "declined" : null,
    })),
    // A group has at least one row, so there is a last time.
    downloaded: downloaded.flatMap(({ at, ...one }) => (at ? [{ ...one, at }] : [])),
    left: stay.left,
  };
}

/**
 * Deletes who downloaded what after a year. The mark stays with the track, or
 * a copy could no longer be followed to anybody, but its times go as well.
 */
export async function deleteOldDownloads(): Promise<void> {
  const tooOld = sql`now() - make_interval(months => ${DOWNLOAD_MONTHS})`;
  await db().delete(poolDownload).where(lt(poolDownload.downloadedAt, tooOld));
  await db()
    .update(downloadMark)
    .set({ firstDownloadedAt: null, lastDownloadedAt: null })
    .where(and(downloadMark.fromPool, lt(downloadMark.lastDownloadedAt, tooOld)));
}
