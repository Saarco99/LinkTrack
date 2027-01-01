import "server-only";
import {
  aliasedTable,
  and,
  desc,
  eq,
  inArray,
  isNull,
  lt,
  not,
  notExists,
  or,
  sql,
  type SQLWrapper,
} from "drizzle-orm";
import { db } from "@/server/db/client";
import {
  artistProfile,
  listenerProfile,
  poolEntry,
  poolKeep,
  poolListen,
  poolOutNow,
  poolReaction,
  track,
  trackAudio,
} from "@/server/db/schema";
import { CHART_DAYS } from "@/server/domain/pool-chart";
import { FEED_MEMORY_DAYS } from "@/server/domain/pool-for-you";
import { FULL_FROM_BYTES, LOADS_KEPT_DAYS } from "@/server/domain/pool-full-track";
import { minePage, type MineFacts, type MinePage, type MineView } from "@/server/domain/pool-mine";
import { POOL_REACTIONS } from "@/server/domain/pool-reactions";
import { keepTotalsOf } from "@/server/repositories/pool-totals";
import { canBeHeard, today } from "./pool";
import {
  artistOnceOut,
  outTrackId,
  storeButtonsOf,
  titleOnceOut,
  type StoreButton,
} from "./pool-out-now";
import { lockForListener, reactInPool } from "./pool-results";

/*
 * What a listener did in the pool, for their own page (#276, #366). It names
 * tracks that have left as well, and plays none of them.
 */

/** So many tracks are looked through: what they kept or liked first, then the newest. */
export const HISTORY_READ = 1000;

/** One track, whatever they did in how many of its stays. */
export interface OwnTrack extends MineFacts {
  /** The stay that is on now, or else the last one they did something in. */
  entryId: string;
  /** It is in the pool now. */
  inPool: boolean;
  /** False too once it has left. */
  hasArtwork: boolean;
  like: boolean;
  wouldPlay: boolean;
  /** The last day they played it, in UTC. */
  day: string | null;
  /** The furthest they got, in percent: 0, 25, 50, 75 or 100. */
  depth: number;
}
export type ShownTrack = OwnTrack & {
  /** Where to find it, once it is out and its artist agreed to tell listeners. */
  links: StoreButton[];
};

/** What the page shows of a track only while it is in the pool. */
const whileIn = <Value>(column: SQLWrapper) =>
  sql<Value | null>`case when ${canBeHeard} then ${column} end`;

async function ownTracks(userId: string) {
  const stay = aliasedTable(poolEntry, "stay");
  // What they kept, pressed and played, one row for each time, and then for each track.
  const deeds = sql`(
    select entry_id, kept_at, null::timestamptz as liked_at, null::timestamptz as would_play_at,
      null::date as day, null::smallint as depth
    from ${poolKeep} where user_id = ${userId}
    union all
    select entry_id, null, liked_at, would_play_at, null, null
    from ${poolReaction} where user_id = ${userId}
    union all
    select entry_id, null, null, null, max(day), max(depth)
    from ${poolListen} where user_id = ${userId} and played group by entry_id
  ) as deed`;
  const newest = sql`greatest(max(kept_at), max(liked_at), max(would_play_at), max(day))`;
  const did = db()
    .$with("did")
    .as(
      db()
        .select({
          trackId: sql<string>`${stay.trackId}`.as("did_track_id"),
          entryId:
            sql<string>`(array_agg(${stay.id} order by ${stay.startsAt} desc, ${stay.id}))[1]`.as(
              "did_entry_id",
            ),
          keptAt: sql`max(kept_at)`.as("did_kept_at"),
          likedAt: sql`max(liked_at)`.as("did_liked_at"),
          wouldPlayAt: sql`max(would_play_at)`.as("did_would_play_at"),
          day: sql<string | null>`max(day)::text`.as("did_day"),
          depth: sql<number>`coalesce(max(depth), 0)`.mapWith(Number).as("did_depth"),
        })
        .from(deeds)
        .innerJoin(stay, sql`${stay.id} = deed.entry_id`)
        .groupBy(stay.trackId)
        .orderBy(
          sql`(max(kept_at) is null and max(liked_at) is null and max(would_play_at) is null)`,
          desc(newest),
          stay.trackId,
        )
        .limit(HISTORY_READ),
    );
  const time = (column: SQLWrapper) => sql<Date | null>`${column}`.mapWith(poolKeep.keptAt);
  const rows = await db()
    .with(did)
    .selectDistinctOn([track.id], {
      entryId: poolEntry.id,
      title: titleOnceOut,
      artist: artistOnceOut,
      inPool: sql<boolean>`coalesce(${canBeHeard}, false)`,
      hasArtwork: sql<boolean>`coalesce(${canBeHeard}, false) and ${track.artworkUrl} is not null`,
      bpm: whileIn<number>(track.bpm),
      musicalKey: whileIn<string>(track.musicalKey),
      keptAt: time(did.keptAt),
      likedAt: time(sql`greatest(${did.likedAt}, ${did.wouldPlayAt})`),
      like: sql<boolean>`${did.likedAt} is not null`,
      wouldPlay: sql<boolean>`${did.wouldPlayAt} is not null`,
      day: did.day,
      depth: did.depth,
      outTrackId,
    })
    .from(did)
    .innerJoin(track, eq(track.id, did.trackId))
    // A stay they know nothing of counts only while it can be heard: its title
    // was perhaps there for a minute, by mistake.
    .innerJoin(
      poolEntry,
      or(
        eq(poolEntry.id, did.entryId),
        and(eq(poolEntry.trackId, did.trackId), isNull(poolEntry.closedAt)),
      ),
    )
    .leftJoin(trackAudio, eq(trackAudio.trackId, track.id))
    .leftJoin(artistProfile, eq(artistProfile.workspaceId, poolEntry.workspaceId))
    .leftJoin(poolOutNow, eq(poolOutNow.trackId, track.id))
    .where(or(canBeHeard, eq(poolEntry.id, did.entryId)))
    .orderBy(track.id, desc(sql`coalesce(${canBeHeard}, false)`));
  return rows.map((row) => ({
    ...row,
    playedAt: row.day === null ? null : new Date(`${row.day}T00:00:00Z`),
  }));
}

/** One page of "My tracks". */
export async function myTracks(
  userId: string,
  view: MineView,
): Promise<
  MinePage<ShownTrack> & { /** They have more than the page looks through. */ isCut: boolean }
> {
  const all = await ownTracks(userId);
  const page = minePage(all, view);
  const buttons = await storeButtonsOf(page.tracks.map((one) => one.outTrackId));
  const tracks = page.tracks.map(({ outTrackId: id, ...one }) => ({
    ...one,
    links: buttons.get(id ?? "") ?? [],
  }));
  return { ...page, tracks, isCut: all.length === HISTORY_READ };
}

/** Every stay of the track of this one. */
const staysOfTrack = (entryId: string) => {
  const other = aliasedTable(poolEntry, "other_stay");
  return db()
    .select({ id: other.id })
    .from(other)
    .innerJoin(poolEntry, eq(poolEntry.trackId, other.trackId))
    .where(eq(poolEntry.id, entryId));
};

/** Takes "Like" and "I'd play it" back from a track, in all of its stays: the page shows one of them. */
export async function takeBackPresses(userId: string, entryId: string): Promise<void> {
  const pressed = await db()
    .select({ entryId: poolReaction.entryId })
    .from(poolReaction)
    .where(
      and(eq(poolReaction.userId, userId), inArray(poolReaction.entryId, staysOfTrack(entryId))),
    );
  for (const { entryId: stay } of pressed) {
    for (const reaction of POOL_REACTIONS) {
      await reactInPool({ userId, entryId: stay, reaction, on: false });
    }
  }
}

/**
 * "Keep": the listener's own mark on a track, for this page alone. It is in no
 * number, no order and no notice. It always comes off; it goes on only where
 * the track can be heard and is not their own.
 */
export async function keepTrack(userId: string, entryId: string, on: boolean): Promise<boolean> {
  if (!on) {
    await db()
      .delete(poolKeep)
      .where(and(eq(poolKeep.userId, userId), inArray(poolKeep.entryId, staysOfTrack(entryId))));
    return true;
  }
  return db().transaction(async (tx) => {
    const entry = await lockForListener(tx, userId, entryId);
    if (!entry) return false;
    await tx
      .insert(poolKeep)
      .values({ userId, entryId, workspaceId: entry.workspaceId })
      .onConflictDoNothing();
    return true;
  });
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
