import "server-only";
import {
  and,
  asc,
  count,
  countDistinct,
  desc,
  eq,
  inArray,
  isNull,
  max,
  notExists,
  sql,
  sum,
} from "drizzle-orm";
import { pageWindow, type PageWindow } from "@/lib/pages";
import { db } from "@/server/db/client";
import { PG_FOREIGN_KEY_VIOLATION, pgErrorCode } from "@/server/db/errors";
import {
  listenerProfile,
  privatePool,
  privatePoolLike,
  privatePoolListen,
  privatePoolMember,
  privatePoolTrack,
  track,
  trackAudio,
  workspaceMember,
} from "@/server/db/schema";
import { compactPeaks } from "@/server/domain/audio";
import type { ListenerRole } from "@/server/domain/listener-profile";
import { STATEMENT_VERSION } from "@/server/domain/pool";
import { namesTheProfile } from "@/server/domain/pool-chat";
import type { DownloadOffer, PoolDownloadFile } from "@/server/domain/pool-download";
import { uploadVersion } from "@/server/domain/pool-full-track";
import { PRIVATE_POOL_TRACKS, privatePoolRights } from "@/server/domain/private-pool";
import { hasPlayableFile } from "@/server/repositories/playable-file";
import {
  findPrivatePool,
  findPrivateTrack,
  isOwnTrack,
  listNewPrivateTracks,
  listPrivateTracks,
  wasTakenOutByAdmin,
  type PrivateTrack,
} from "@/server/repositories/private-pool-access";
import { ownerShutOutOf } from "@/server/repositories/shut-out";
import { fileProblem, type FileProblem } from "./pool";
import { privateDownloadOffers } from "./private-pool-downloads";
import { limitsOf, lockPool, poolRests, type Transaction } from "./private-pools";

/*
 * The tracks of private pools (ADR-0012): what goes in and out, the list, the
 * likes, and who listened. What somebody in a pool sees starts from the rule in
 * repositories/private-pool-access.ts. What an artist sees and does with a
 * track of their own goes by its workspace, so that they always get it back.
 */

type Reader = Pick<Transaction, "select">;

/** What keeps a track out of every private pool: nobody could hear it there. */
export type PrivateTrackProblem =
  | FileProblem
  /** An admin took it out of the pool for everybody. */
  | "removed"
  /** The account of its artist is shut out. */
  | "blocked";

/** For a query with `track`, and `track_audio` where there is one. The same conditions as for hearing it. */
const facts = {
  archivedAt: track.archivedAt,
  contentType: trackAudio.contentType,
  playable: sql<boolean>`coalesce(${hasPlayableFile}, false)`,
  streamFailed: sql<boolean>`${trackAudio.streamFailedAt} is not null`,
  isShutOut: ownerShutOutOf(track.workspaceId),
  wasRemoved: wasTakenOutByAdmin,
};
function problemOf(
  found: Parameters<typeof fileProblem>[0] & { isShutOut: boolean; wasRemoved: boolean },
): PrivateTrackProblem | null {
  if (found.isShutOut) return "blocked";
  return found.wasRemoved ? "removed" : fileProblem(found);
}

const joinAudio = and(
  eq(trackAudio.workspaceId, track.workspaceId),
  eq(trackAudio.trackId, track.id),
);

/**
 * The pool, for somebody who may add tracks of this workspace to it now: they
 * belong to the workspace, and the pool lets them.
 */
async function poolToAddTo(
  input: { workspaceId: string; userId: string; poolId: string },
  reader?: Reader,
) {
  const { workspaceId, userId, poolId } = input;
  const pool = await findPrivatePool(userId, poolId, reader);
  if (!pool || !privatePoolRights(pool.role, pool.adders).addTracks) return null;
  const [member] = await (reader ?? db())
    .select({ userId: workspaceMember.userId })
    .from(workspaceMember)
    .where(and(eq(workspaceMember.workspaceId, workspaceId), eq(workspaceMember.userId, userId)));
  return member ? pool : null;
}

async function countTracks(reader: Reader, poolId: string): Promise<number> {
  const [row] = await reader
    .select({ value: count() })
    .from(privatePoolTrack)
    .where(eq(privatePoolTrack.poolId, poolId));
  return row?.value ?? 0;
}

const placeOf = (poolId: string, trackId: string) =>
  and(eq(privatePoolTrack.poolId, poolId), eq(privatePoolTrack.trackId, trackId));

export type AddTrackResult =
  | { ok: true }
  | {
      ok: false;
      code:
        | PrivateTrackProblem
        /** Not in the pool, or may not add there, or not with a track of this workspace. */
        | "not_allowed"
        /** They agreed to another text about rights and AI than the one of today. */
        | "statement"
        | "not_found"
        /** The plan that the pool came with does not take anything new. */
        | "rests"
        /** `PRIVATE_POOL_TRACKS` are in there. */
        | "full";
    };

/**
 * Puts a track of somebody's own in a pool. They pressed the button and agreed
 * to the statement; nothing else ever calls this. One that is in there stays as
 * it is, but for what people may download: the last answer counts.
 */
export async function addTrackToPrivatePool(input: {
  workspaceId: string;
  userId: string;
  poolId: string;
  trackId: string;
  statementVersion: number;
  /** What people there may download. Nothing when it is left out. */
  downloadFile?: PoolDownloadFile | null;
}): Promise<AddTrackResult> {
  const { workspaceId, userId, poolId, trackId, statementVersion, downloadFile } = input;
  const seen = await poolToAddTo(input);
  if (!seen) return { ok: false, code: "not_allowed" };
  if (statementVersion !== STATEMENT_VERSION) return { ok: false, code: "statement" };
  const limits = await limitsOf(seen.workspaceId);
  return db().transaction(async (tx): Promise<AddTrackResult> => {
    const pool = (await lockPool(tx, poolId)) ? await poolToAddTo(input, tx) : null;
    if (!pool) return { ok: false, code: "not_allowed" };
    // Held, so that archiving it waits and then takes it out again.
    const [found] = await tx
      .select(facts)
      .from(track)
      .leftJoin(trackAudio, joinAudio)
      .where(
        and(eq(track.workspaceId, workspaceId), eq(track.id, trackId), eq(track.isSample, false)),
      )
      .for("share", { of: track });
    if (!found) return { ok: false, code: "not_found" };
    const problem = problemOf(found);
    if (problem) return { ok: false, code: problem };
    const [there] = await tx
      .select({ id: privatePoolTrack.id })
      .from(privatePoolTrack)
      .where(placeOf(poolId, trackId));
    if (there) {
      if (downloadFile !== undefined) {
        await tx
          .update(privatePoolTrack)
          .set({ downloadFile })
          .where(eq(privatePoolTrack.id, there.id));
      }
      return { ok: true };
    }
    if (await poolRests(tx, pool, limits)) return { ok: false, code: "rests" };
    if ((await countTracks(tx, poolId)) >= PRIVATE_POOL_TRACKS) return { ok: false, code: "full" };
    await tx.insert(privatePoolTrack).values({
      workspaceId,
      trackId,
      poolId,
      addedBy: userId,
      statementVersion,
      downloadFile,
      // Not now(), which is when the transaction began: another one may have
      // come in, and been seen, while this one waited for the lock.
      addedAt: sql`clock_timestamp()`,
    });
    return { ok: true };
  });
}

export interface TracksToAdd {
  /** Why no track at all can go in now. */
  closed: "rests" | "full" | null;
  tracks: {
    trackId: string;
    title: string;
    version: string | null;
    /** Why this one cannot. */
    problem: PrivateTrackProblem | null;
  }[];
}

/**
 * An artist's own tracks that are not in the pool, the newest first. Archived
 * ones are left out. Null for somebody who may not add any.
 */
export async function tracksToAdd(
  workspaceId: string,
  userId: string,
  poolId: string,
): Promise<TracksToAdd | null> {
  const pool = await poolToAddTo({ workspaceId, userId, poolId });
  if (!pool) return null;
  const limits = await limitsOf(pool.workspaceId);
  const [rests, inThere, rows] = await Promise.all([
    poolRests(db(), pool, limits),
    countTracks(db(), poolId),
    db()
      .select({ trackId: track.id, title: track.title, version: track.version, ...facts })
      .from(track)
      .leftJoin(trackAudio, joinAudio)
      .where(
        and(
          eq(track.workspaceId, workspaceId),
          eq(track.isSample, false),
          isNull(track.archivedAt),
          notExists(
            db()
              .select({ id: privatePoolTrack.id })
              .from(privatePoolTrack)
              .where(
                and(eq(privatePoolTrack.poolId, poolId), eq(privatePoolTrack.trackId, track.id)),
              ),
          ),
        ),
      )
      .orderBy(desc(track.createdAt), desc(track.id)),
  ]);
  return {
    closed: rests ? "rests" : inThere >= PRIVATE_POOL_TRACKS ? "full" : null,
    tracks: rows.map(({ trackId, title, version, ...found }) => ({
      trackId,
      title,
      version,
      problem: problemOf(found),
    })),
  };
}

/**
 * Takes a track out, for everybody from their next request on: any track for
 * whoever made the pool and the managers, their own for the others. False for
 * everything else, whether it is in there or not.
 */
export async function takeTrackOut(input: {
  userId: string;
  poolId: string;
  placeId: string;
}): Promise<boolean> {
  const { userId, poolId, placeId } = input;
  return db().transaction(async (tx) => {
    const pool = (await lockPool(tx, poolId)) ? await findPrivatePool(userId, poolId, tx) : null;
    if (!pool) return false;
    const { takeOutTracks } = privatePoolRights(pool.role, pool.adders);
    const gone = await tx
      .delete(privatePoolTrack)
      .where(
        and(
          eq(privatePoolTrack.poolId, poolId),
          eq(privatePoolTrack.id, placeId),
          takeOutTracks ? undefined : isOwnTrack(userId),
        ),
      )
      .returning({ id: privatePoolTrack.id });
    return gone.length > 0;
  });
}

/**
 * The same from the track's own page, by its workspace alone. It asks for
 * nothing else, so that an artist gets their music back out of a pool they
 * cannot open any more.
 */
export async function takeOwnTrackOut(input: {
  workspaceId: string;
  trackId: string;
  poolId: string;
}): Promise<boolean> {
  const { workspaceId, trackId, poolId } = input;
  return db().transaction(async (tx) => {
    if (!(await lockPool(tx, poolId))) return false;
    const gone = await tx
      .delete(privatePoolTrack)
      .where(and(eq(privatePoolTrack.workspaceId, workspaceId), placeOf(poolId, trackId)))
      .returning({ id: privatePoolTrack.id });
    return gone.length > 0;
  });
}

export interface PlaceOfTrack {
  poolId: string;
  name: string;
  /** With whoever made the pool and the artist. */
  people: number;
  addedAt: Date;
  /** The file that people there may download. */
  downloadFile: PoolDownloadFile | null;
}

/** The private pools a track is in, for its own page. By its workspace alone, as with taking it out. */
export async function placesOfTrack(workspaceId: string, trackId: string): Promise<PlaceOfTrack[]> {
  return db()
    .select({
      poolId: privatePool.id,
      name: privatePool.name,
      people: count(privatePoolMember.userId),
      addedAt: privatePoolTrack.addedAt,
      downloadFile: privatePoolTrack.downloadFile,
    })
    .from(privatePoolTrack)
    .innerJoin(privatePool, eq(privatePool.id, privatePoolTrack.poolId))
    .innerJoin(privatePoolMember, eq(privatePoolMember.poolId, privatePool.id))
    .where(
      and(eq(privatePoolTrack.workspaceId, workspaceId), eq(privatePoolTrack.trackId, trackId)),
    )
    .groupBy(privatePool.id, privatePoolTrack.id)
    .orderBy(asc(privatePoolTrack.addedAt), asc(privatePool.id));
}

/** A track as everybody in the pool sees it. Nothing here says who added it (ADR-0012, section 5). */
export interface PrivatePoolTrack {
  placeId: string;
  /** For the way to its own page. Null for a track that is not yours. */
  trackId: string | null;
  title: string;
  version: string | null;
  /** As on a listening page: what the artist wrote for the track or in Profile. */
  artist: string | null;
  bpm: number | null;
  musicalKey: string | null;
  /** In the artist's own words. */
  genre: string | null;
  durationMs: number | null;
  hasArtwork: boolean;
  /** For `v` in the address of its sound. Another file has another one. */
  sound: string;
  /** For the small player. */
  peaks: readonly number[] | null;
  isYours: boolean;
  /** It came in since they last had the pool in front of them. */
  isNew: boolean;
  /** Its artist can be written to from here. */
  takesMessages: boolean;
  /** The file they may have. Null while they may only listen. */
  download: DownloadOffer | null;
  likedByYou: boolean;
  /** The listener names of everybody else who likes it, the first one at the front. */
  likedBy: string[];
  /** How many people heard it, in all private pools. Null for a track that is not yours. */
  listeners: number | null;
}

/** Each one comes with its waveform, so that a press on a phone finds everything there. */
export const PRIVATE_TRACKS_ON_A_PAGE = 50;

/**
 * What somebody can hear in a pool now, the newest at the front, one page of
 * it. Nothing for everybody who is not in it.
 */
export async function privatePoolTracks(
  userId: string,
  poolId: string,
  page = 1,
): Promise<{ tracks: PrivatePoolTrack[]; window: PageWindow }> {
  const all = await listPrivateTracks(userId, poolId);
  const window = pageWindow(all.length, page, PRIVATE_TRACKS_ON_A_PAGE);
  const tracks = all.slice(window.offset, window.to);
  if (tracks.length === 0) return { tracks: [], window };
  const own = tracks.filter((one) => one.isYours).map((one) => one.trackId);
  const [offers, waveforms, likes, listened] = await Promise.all([
    privateDownloadOffers(userId, tracks),
    db()
      .select({ audioId: trackAudio.id, peaks: trackAudio.peaks })
      .from(trackAudio)
      .where(
        inArray(
          trackAudio.id,
          tracks.map((one) => one.audioId),
        ),
      ),
    db()
      .select({
        trackId: privatePoolLike.trackId,
        userId: privatePoolLike.userId,
        name: listenerProfile.publicName,
      })
      .from(privatePoolLike)
      .innerJoin(listenerProfile, eq(listenerProfile.userId, privatePoolLike.userId))
      .where(eq(privatePoolLike.poolId, poolId))
      .orderBy(asc(privatePoolLike.likedAt), asc(privatePoolLike.userId)),
    own.length === 0
      ? []
      : db()
          .select({
            trackId: privatePoolListen.trackId,
            people: countDistinct(privatePoolListen.userId),
          })
          .from(privatePoolListen)
          .where(and(inArray(privatePoolListen.trackId, own), privatePoolListen.played))
          .groupBy(privatePoolListen.trackId),
  ]);
  const peaksOf = new Map(waveforms.map((one) => [one.audioId, one.peaks]));
  const likesOf = Map.groupBy(likes, (like) => like.trackId);
  const peopleOf = new Map(listened.map((one) => [one.trackId, one.people]));
  const shown = tracks.map((one) => {
    const theirs = likesOf.get(one.trackId) ?? [];
    return {
      placeId: one.id,
      trackId: one.isYours ? one.trackId : null,
      title: one.title,
      version: one.version,
      artist: one.artist,
      bpm: one.bpm,
      musicalKey: one.musicalKey,
      genre: one.genre,
      durationMs: one.durationMs,
      hasArtwork: one.artworkUrl !== null,
      sound: uploadVersion(one.audioId),
      peaks: compactPeaks(peaksOf.get(one.audioId) ?? null),
      isYours: one.isYours,
      isNew: one.isNew,
      takesMessages: takesMessages(one),
      download: offers.get(one.id) ?? null,
      likedByYou: theirs.some((like) => like.userId === userId),
      likedBy: theirs.filter((like) => like.userId !== userId).map((like) => like.name),
      listeners: one.isYours ? (peopleOf.get(one.trackId) ?? 0) : null,
    };
  });
  return { tracks: shown, window };
}

/** Not one's own, and not under a name that should not lead to the artist. */
export const takesMessages = (
  one: Pick<PrivateTrack, "isYours" | "artistOnTrack" | "artistInProfile">,
): boolean => !one.isYours && namesTheProfile(one.artistOnTrack, one.artistInProfile);

/** When each track came in that is new to somebody, by its pool. */
export const newPrivateTracks = async (
  userId: string,
): Promise<{ poolId: string; addedAt: Date }[]> =>
  (await listNewPrivateTracks(userId)).map(({ poolId, addedAt }) => ({ poolId, addedAt }));

/**
 * They had the list with this track as the newest one in front of them. One
 * that came in meanwhile stays new.
 */
export async function markPrivateTracksSeen(input: {
  userId: string;
  poolId: string;
  newestId: string;
}): Promise<void> {
  const { userId, poolId, newestId } = input;
  const newest = sql`(select ${privatePoolTrack.addedAt} from ${privatePoolTrack}
    where ${privatePoolTrack.id} = ${newestId} and ${privatePoolTrack.poolId} = ${poolId})`;
  await db()
    .update(privatePoolMember)
    // Without such a track, `greatest` keeps what is there.
    .set({ seenAt: sql`greatest(${privatePoolMember.seenAt}, ${newest})` })
    .where(and(eq(privatePoolMember.poolId, poolId), eq(privatePoolMember.userId, userId)));
}

/** Likes a track, or takes it back. False when they cannot hear it now, and for a track of their own. */
export async function setPrivateLike(input: {
  userId: string;
  placeId: string;
  liked: boolean;
}): Promise<boolean> {
  const { userId, placeId, liked } = input;
  const heard = await findPrivateTrack(userId, placeId);
  if (!heard || heard.isYours) return false;
  const { poolId, trackId, workspaceId } = heard;
  if (!liked) {
    await db()
      .delete(privatePoolLike)
      .where(
        and(
          eq(privatePoolLike.poolId, poolId),
          eq(privatePoolLike.trackId, trackId),
          eq(privatePoolLike.userId, userId),
        ),
      );
    return true;
  }
  try {
    await db()
      .insert(privatePoolLike)
      .values({ poolId, trackId, userId, workspaceId })
      .onConflictDoNothing();
    return true;
  } catch (error) {
    // They, or the track, were taken out at this very moment.
    if (pgErrorCode(error) === PG_FOREIGN_KEY_VIOLATION) return false;
    throw error;
  }
}

export interface PrivateTrackListener {
  /** Their listener name. */
  name: string;
  /** What they do with music, from their listener side. */
  work: ListenerRole;
  /** The furthest they got, in percent: 0, 25, 50, 75 or 100. */
  depth: number;
  /** The longest visit of each day, added up. */
  listenedMs: number;
  lastHeardAt: Date;
}

/**
 * Who played a track in private pools, for its artist: all pools together, the
 * latest at the front. Also people who left, were taken out, or heard it in a
 * pool it is not in any more.
 */
export async function listenersOfPrivateTrack(
  workspaceId: string,
  trackId: string,
): Promise<PrivateTrackListener[]> {
  const lastHeardAt = max(privatePoolListen.heardAt);
  return db()
    .select({
      name: listenerProfile.publicName,
      work: listenerProfile.role,
      depth: sql<number>`max(${privatePoolListen.depth})`.mapWith(Number),
      listenedMs: sql<number>`${sum(privatePoolListen.listenedMs)}`.mapWith(Number),
      // Every day with a play has a time.
      lastHeardAt: sql<Date>`${lastHeardAt}`.mapWith(privatePoolListen.heardAt),
    })
    .from(privatePoolListen)
    .innerJoin(listenerProfile, eq(listenerProfile.userId, privatePoolListen.userId))
    .where(
      and(
        eq(privatePoolListen.workspaceId, workspaceId),
        eq(privatePoolListen.trackId, trackId),
        privatePoolListen.played,
      ),
    )
    .groupBy(listenerProfile.userId)
    .orderBy(desc(lastHeardAt), asc(listenerProfile.userId));
}
