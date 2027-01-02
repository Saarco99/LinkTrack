import "server-only";
import { and, asc, count, desc, eq, gte, lt, max, sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import { listenerProfile, privatePoolDownload, privatePoolTrack, track } from "@/server/db/schema";
import { audioFormatOf } from "@/server/domain/audio";
import { markedFormatOf } from "@/server/domain/leaks/marking";
import type { ListenerRole } from "@/server/domain/listener-profile";
import {
  DOWNLOAD_MONTHS,
  DOWNLOADS_A_DAY,
  type DownloadOffer,
  type PoolDownloadFile,
} from "@/server/domain/pool-download";
import { blockedArtists } from "@/server/repositories/chat-blocks";
import { findPrivateTrack, type PrivateTrack } from "@/server/repositories/private-pool-access";
import {
  sendCopy,
  startCopy,
  type CopyRequest,
  type DownloadsOf,
  type Executor,
} from "./listener-copies";
import { marksAreOn, type MarkingDeps } from "./marked-downloads";

/*
 * Downloads in private pools (ADR-0012). For each pool the artist says whether
 * people there may have the file, and which one. Nobody asks for it, and there
 * is no promise and no first day as in the track pool: these people were
 * invited by name.
 */

type Downloadable = Pick<PrivateTrack, "isYours" | "downloadFile" | "workspaceId">;

/** Not one's own, and not when either side blocked the other. */
async function mayDownload<Track extends Downloadable>(
  reader: Executor,
  userId: string,
  tracks: readonly Track[],
): Promise<(Track & { downloadFile: PoolDownloadFile })[]> {
  const open = tracks.flatMap((one) =>
    one.downloadFile === null || one.isYours ? [] : [{ ...one, downloadFile: one.downloadFile }],
  );
  const artists = [...new Set(open.map(({ workspaceId }) => workspaceId))];
  const blocked = await blockedArtists(userId, artists, reader);
  return open.filter(({ workspaceId }) => !blocked.has(workspaceId));
}

/** What the list of a pool offers this person, by the track's place. */
export async function privateDownloadOffers(
  userId: string,
  tracks: readonly PrivateTrack[],
  deps: MarkingDeps = {},
): Promise<Map<string, DownloadOffer>> {
  const open = await mayDownload(db(), userId, tracks);
  if (open.length === 0) return new Map();
  const marked = await marksAreOn(deps);
  return new Map(
    open.map(({ id, downloadFile, contentType }) => {
      const file = downloadFile === "mp3" ? "mp3" : audioFormatOf(contentType);
      return [id, { format: marked ? markedFormatOf(file) : file, marked }];
    }),
  );
}

async function startedToday(reader: Executor, userId: string): Promise<number> {
  const startOfToday = sql`date_trunc('day', now() at time zone 'utc') at time zone 'utc'`;
  const [today] = await reader
    .select({ downloads: count() })
    .from(privatePoolDownload)
    .where(
      and(
        eq(privatePoolDownload.userId, userId),
        gte(privatePoolDownload.downloadedAt, startOfToday),
      ),
    );
  return today?.downloads ?? 0;
}

const downloads: DownloadsOf = {
  find: async (reader, userId, placeId) => {
    const heard = await findPrivateTrack(userId, placeId, reader);
    const [found] = heard ? await mayDownload(reader, userId, [heard]) : [];
    if (!found) return null;
    const { workspaceId, downloadFile, trackId, title, version, artist } = found;
    const { bpm, musicalKey, genre } = found;
    const details = { trackId, title, version, artist, bpm, musicalKey, genre };
    return { workspaceId, downloadFile, details };
  },
  mayStart: async (reader, userId) => (await startedToday(reader, userId)) < DOWNLOADS_A_DAY,
  // The rule about who hears a track asks that as well.
  isShutOut: async () => false,
  count: async (tx, { workspaceId, userId, details: { trackId } }) => {
    await tx.insert(privatePoolDownload).values({ workspaceId, trackId, userId });
  },
  path: (placeId) => `/pool/private/tracks/${placeId}/download`,
  page: () => "/pool/private",
};

export const startPrivateDownload = (
  { placeId, ...input }: { userId: string; placeId: string; signal?: AbortSignal },
  deps?: MarkingDeps,
) => startCopy(downloads, { ...input, id: placeId }, deps);

export const sendPrivateDownload = (
  { placeId, ...input }: Omit<CopyRequest, "id"> & { placeId: string },
  deps?: MarkingDeps,
) => sendCopy(downloads, { ...input, id: placeId }, deps);

/** Why a download did not start: the number of the day, or null when this track gives them none. */
export async function whyNoPrivateDownload(
  userId: string,
  placeId: string,
  now = new Date(),
): Promise<{ state: "open" } | { state: "used_up"; until: Date } | null> {
  if (!(await downloads.find(db(), userId, placeId))) return null;
  if (await downloads.mayStart(db(), userId)) return { state: "open" };
  const until = new Date(now);
  until.setUTCHours(24, 0, 0, 0);
  return { state: "used_up", until };
}

/**
 * The artist says it for one pool, from the track's own page. Like taking the
 * track out, it asks for nothing but the workspace: "no" has to work for a
 * pool they cannot open any more. False when the track is not in there.
 */
export async function setPrivateDownloads(input: {
  workspaceId: string;
  trackId: string;
  poolId: string;
  downloadFile: PoolDownloadFile | null;
}): Promise<boolean> {
  const { workspaceId, trackId, poolId, downloadFile } = input;
  const changed = await db()
    .update(privatePoolTrack)
    .set({ downloadFile })
    .where(
      and(
        eq(privatePoolTrack.workspaceId, workspaceId),
        eq(privatePoolTrack.trackId, trackId),
        eq(privatePoolTrack.poolId, poolId),
      ),
    )
    .returning({ id: privatePoolTrack.id });
  return changed.length > 0;
}

export interface PrivateDownloader {
  name: string;
  work: ListenerRole;
  times: number;
  lastAt: Date;
}

/** Who downloaded a track in private pools, each person once, the last one first. For its artist. */
export async function downloadersOfPrivateTrack(
  workspaceId: string,
  trackId: string,
): Promise<PrivateDownloader[]> {
  const last = max(privatePoolDownload.downloadedAt);
  return db()
    .select({
      name: listenerProfile.publicName,
      work: listenerProfile.role,
      times: count(),
      // A group has at least one row.
      lastAt: sql<Date>`${last}`.mapWith(privatePoolDownload.downloadedAt),
    })
    .from(privatePoolDownload)
    .innerJoin(listenerProfile, eq(listenerProfile.userId, privatePoolDownload.userId))
    .where(
      and(
        eq(privatePoolDownload.workspaceId, workspaceId),
        eq(privatePoolDownload.trackId, trackId),
      ),
    )
    .groupBy(listenerProfile.userId)
    .orderBy(desc(last), listenerProfile.userId);
}

/** Each of them, as the artist sees them, for "Download my data". */
export async function privateDownloadsOf(workspaceId: string) {
  return db()
    .select({
      track: track.title,
      listener: listenerProfile.publicName,
      role: listenerProfile.role,
      downloadedAt: privatePoolDownload.downloadedAt,
    })
    .from(privatePoolDownload)
    .innerJoin(track, eq(track.id, privatePoolDownload.trackId))
    .innerJoin(listenerProfile, eq(listenerProfile.userId, privatePoolDownload.userId))
    .where(eq(privatePoolDownload.workspaceId, workspaceId))
    .orderBy(asc(privatePoolDownload.downloadedAt), asc(privatePoolDownload.id));
}

/** After a year, as in the track pool. */
export async function deleteOldPrivateDownloads(): Promise<void> {
  const tooOld = sql`now() - make_interval(months => ${DOWNLOAD_MONTHS})`;
  await db().delete(privatePoolDownload).where(lt(privatePoolDownload.downloadedAt, tooOld));
}
