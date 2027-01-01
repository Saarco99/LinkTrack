import "server-only";
import { aliasedTable, and, desc, eq, lt, not, notExists, or, sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import {
  artistProfile,
  listenerProfile,
  poolEntry,
  poolListen,
  poolOutNow,
  poolReaction,
  track,
  trackAudio,
} from "@/server/db/schema";
import { CHART_DAYS } from "@/server/domain/pool-chart";
import { FEED_MEMORY_DAYS } from "@/server/domain/pool-for-you";
import { FULL_FROM_BYTES, LOADS_KEPT_DAYS } from "@/server/domain/pool-full-track";
import { keepTotalsOf } from "@/server/repositories/pool-totals";
import { canBeHeard, today } from "./pool";
import {
  artistOnceOut,
  outTrackId,
  storeButtonsOf,
  titleOnceOut,
  type StoreButton,
} from "./pool-out-now";

/*
 * What a listener did in the pool, for their own page (#276). It names tracks
 * that have left as well, and plays none of them.
 */

/** More than anybody reads on one page. */
export const HISTORY_SHOWN = 100;

interface OwnTrack {
  entryId: string;
  /** Null for a track that an admin took out, or whose artist is shut out. */
  title: string | null;
  artist: string | null;
  /** It is in the pool now. */
  inPool: boolean;
  /** Where to find it, once it is out and its artist agreed to tell listeners. */
  links: StoreButton[];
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
  title: titleOnceOut,
  artist: artistOnceOut,
  inPool: sql<boolean>`coalesce(${canBeHeard}, false)`,
  outTrackId,
};

async function withLinks<Row extends { outTrackId: string | null }>(rows: Row[]) {
  const buttons = await storeButtonsOf(rows.map((row) => row.outTrackId));
  return rows.map(({ outTrackId: id, ...row }) => ({ ...row, links: buttons.get(id ?? "") ?? [] }));
}

/** The newest press first. */
export async function likedTracks(userId: string): Promise<LikedTrack[]> {
  const { likedAt, wouldPlayAt } = poolReaction;
  const rows = await db()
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
    .leftJoin(poolOutNow, eq(poolOutNow.trackId, track.id))
    .where(eq(poolReaction.userId, userId))
    .orderBy(desc(sql`greatest(${likedAt}, ${wouldPlayAt})`), poolEntry.id)
    .limit(HISTORY_SHOWN);
  return withLinks(rows);
}

/** Something that "Clear my history" deletes: a play, or a track they only swiped past. */
export async function hasHistory(userId: string): Promise<boolean> {
  const [row] = await db()
    .select({ entryId: poolListen.entryId })
    .from(poolListen)
    .where(and(eq(poolListen.userId, userId), or(poolListen.played, poolListen.shown)))
    .limit(1);
  return row !== undefined;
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
  const rows = await db()
    .select({ ...ownTrack, day: played.day, depth: played.depth })
    .from(played)
    .innerJoin(poolEntry, eq(poolEntry.id, played.entryId))
    .innerJoin(track, eq(track.id, poolEntry.trackId))
    .leftJoin(trackAudio, eq(trackAudio.trackId, track.id))
    .leftJoin(artistProfile, eq(artistProfile.workspaceId, poolEntry.workspaceId))
    .leftJoin(poolOutNow, eq(poolOutNow.trackId, track.id))
    .orderBy(desc(played.day), poolEntry.title, poolEntry.id)
    .limit(HISTORY_SHOWN);
  return withLinks(rows);
}

/**
 * Deletes what was stored about a listener's listening. The artists' numbers
 * stay as plain totals. What the server sent today stays without the rest: the
 * daily limit counts it, and `tidyPoolListens` deletes it.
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
      .set({
        listenedMs: 0,
        played: false,
        depth: 0,
        wentOn: false,
        shown: false,
        // Played again today, it is no second play for the artist.
        counted: or(poolListen.counted, poolListen.played),
      })
      .where(eq(poolListen.userId, userId));
  });
}

/**
 * Deletes days that only say how much sound somebody got: of a track they never
 * played, or whose history they cleared. The daily limit reads one day; a page
 * that was open at midnight has one more to report its play. The Top 10 and
 * the order of "For you" ask for sound with a play or a swipe, which may be on
 * another of its days. What somebody swiped past, and a full track that was
 * sent and never played, go after 30 days.
 */
export async function tidyPoolListens(): Promise<void> {
  const other = aliasedTable(poolListen, "other");
  await db()
    .delete(poolListen)
    .where(
      and(
        not(poolListen.played),
        lt(poolListen.day, sql`${today} - 1`),
        or(not(poolListen.shown), lt(poolListen.day, sql`${today} - ${FEED_MEMORY_DAYS}::int`)),
        or(
          // They cleared their history: the page says that this goes within two days.
          poolListen.counted,
          lt(poolListen.fullBytes, FULL_FROM_BYTES),
          lt(poolListen.day, sql`${today} - ${LOADS_KEPT_DAYS}::int`),
        ),
        or(
          poolListen.counted,
          lt(poolListen.day, sql`${today} - ${CHART_DAYS}::int`),
          notExists(
            db()
              .select({ day: other.day })
              .from(other)
              .where(
                and(
                  eq(other.entryId, poolListen.entryId),
                  eq(other.userId, poolListen.userId),
                  or(other.played, other.shown),
                ),
              ),
          ),
        ),
      ),
    );
}
