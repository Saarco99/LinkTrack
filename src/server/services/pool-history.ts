import "server-only";
import { and, desc, eq, isNotNull, lt, or, sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import {
  artistProfile,
  listenerProfile,
  poolEntry,
  poolListen,
  poolReaction,
  track,
  trackAudio,
} from "@/server/db/schema";
import { keepTotalsOf } from "@/server/repositories/pool-totals";
import { canBeHeard, today } from "./pool";

/*
 * What a listener did in the pool, for their own page (#276). It names tracks
 * that have left as well, by the title they had then, and plays none of them.
 */

/** More than anybody reads on one page. */
export const HISTORY_SHOWN = 100;

interface OwnTrack {
  entryId: string;
  title: string;
  artist: string | null;
  /** It is in the pool now. */
  inPool: boolean;
}
export interface LikedTrack extends OwnTrack {
  like: boolean;
  wouldPlay: boolean;
}
export interface PlayedTrack extends OwnTrack {
  /** The last day they played it, in UTC. */
  day: string;
  /** The furthest they got, in percent: 0, 25, 50, 75 or 100. */
  depth: number;
}

const ownTrack = {
  entryId: poolEntry.id,
  title: poolEntry.title,
  artist: sql<string | null>`coalesce(${track.artistDisplay}, ${artistProfile.displayName})`,
  inPool: sql<boolean>`coalesce(${canBeHeard}, false)`,
};

/** The newest press first. */
export async function likedTracks(userId: string): Promise<LikedTrack[]> {
  const { likedAt, wouldPlayAt } = poolReaction;
  return db()
    .select({
      ...ownTrack,
      like: sql<boolean>`${likedAt} is not null`,
      wouldPlay: sql<boolean>`${wouldPlayAt} is not null`,
    })
    .from(poolReaction)
    .innerJoin(poolEntry, eq(poolEntry.id, poolReaction.entryId))
    .innerJoin(track, eq(track.id, poolEntry.trackId))
    .leftJoin(trackAudio, eq(trackAudio.trackId, track.id))
    .leftJoin(artistProfile, eq(artistProfile.workspaceId, poolEntry.workspaceId))
    .where(and(eq(poolReaction.userId, userId), or(isNotNull(likedAt), isNotNull(wouldPlayAt))))
    .orderBy(desc(sql`greatest(${likedAt}, ${wouldPlayAt})`), poolEntry.id)
    .limit(HISTORY_SHOWN);
}

/** The last day first. */
export async function playedTracks(userId: string): Promise<PlayedTrack[]> {
  const played = db()
    .select({
      entryId: poolListen.entryId,
      day: sql<string>`max(${poolListen.day})::text`.as("last_day"),
      depth: sql<number>`max(${poolListen.depth})`.mapWith(Number).as("furthest"),
    })
    .from(poolListen)
    .where(and(eq(poolListen.userId, userId), poolListen.played))
    .groupBy(poolListen.entryId)
    .as("played");
  return db()
    .select({ ...ownTrack, day: played.day, depth: played.depth })
    .from(played)
    .innerJoin(poolEntry, eq(poolEntry.id, played.entryId))
    .innerJoin(track, eq(track.id, poolEntry.trackId))
    .leftJoin(trackAudio, eq(trackAudio.trackId, track.id))
    .leftJoin(artistProfile, eq(artistProfile.workspaceId, poolEntry.workspaceId))
    .orderBy(desc(played.day), poolEntry.title, poolEntry.id)
    .limit(HISTORY_SHOWN);
}

/**
 * Deletes what was stored about a listener's listening. The artists' numbers
 * stay as plain totals. What the server sent today stays without the rest,
 * until the next time: the daily limit counts it.
 */
export async function clearHistory(userId: string): Promise<void> {
  await db().transaction(async (tx) => {
    // Listening that is being saved now is waited for, and then counted.
    await tx
      .select({ userId: listenerProfile.userId })
      .from(listenerProfile)
      .where(eq(listenerProfile.userId, userId))
      .for("update");
    await keepTotalsOf(tx, userId, "heard");
    await tx
      .delete(poolListen)
      .where(and(eq(poolListen.userId, userId), lt(poolListen.day, today)));
    await tx
      .update(poolListen)
      .set({ listenedMs: 0, played: false, depth: 0 })
      .where(eq(poolListen.userId, userId));
  });
}
