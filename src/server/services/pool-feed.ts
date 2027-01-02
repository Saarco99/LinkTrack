import "server-only";
import {
  aliasedTable,
  and,
  asc,
  countDistinct,
  desc,
  eq,
  inArray,
  isNotNull,
  sql,
  type SQL,
} from "drizzle-orm";
import { db } from "@/server/db/client";
import {
  listenerProfile,
  poolChart,
  poolEntry,
  poolHidden,
  poolKeep,
  poolListen,
  poolReaction,
  track,
  trackAudio,
} from "@/server/db/schema";
import { knownGenres, type Genre } from "@/server/domain/genres";
import type { ListenerRole } from "@/server/domain/listener-profile";
import type { PoolOrder } from "@/server/domain/pool";
import { CHART_IS_SHOWN, CHART_SIZE } from "@/server/domain/pool-chart";
import { fits, isWorthAFilter, type Fit } from "@/server/domain/pool-fit";
import {
  FEED_LENGTH,
  rolesShown,
  shownNumbers,
  type FeedNumbers,
  type RoleCount,
} from "@/server/domain/pool-feed";
import { canBeHeard, inChartOrder, poolTracks, type PoolTrack } from "./pool";
import { downloadOffers, type PoolDownloadOffer } from "./pool-downloads";
import { inOrderForYou } from "./pool-for-you";
import { openReportsOf } from "./pool-reports";
import { isOwn, stayNumbers, type PoolResults } from "./pool-results";

/*
 * The swipe feed (ADR-0008). Its order is worked out once, when the page
 * opens: the page then asks for the tracks by id, so nothing repeats or is left
 * out while tracks come and go.
 */

export interface FeedView {
  order: PoolOrder;
  /** Null: every genre. */
  genres: readonly Genre[] | null;
  /** What the tracks have to mix with. Never a part of the order, and not for the Top 10. */
  fit?: Fit | null;
}

const inGenres = (genres: readonly Genre[]): SQL =>
  sql`${poolEntry.genres} && array[${sql.join(
    genres.map((genre) => sql`${genre}`),
    sql`, `,
  )}]::text[]`;

const heardBy = (userId: string) => sql<boolean>`exists (
  select 1 from ${poolListen}
  where ${poolListen.entryId} = ${poolEntry.id} and ${poolListen.userId} = ${userId}
    and ${poolListen.played})`;

export const hiddenBy = (userId: string) => sql`exists (
  select 1 from ${poolHidden}
  where ${poolHidden.trackId} = ${poolEntry.trackId} and ${poolHidden.userId} = ${userId})`;

/** In any stay of the track: for the listener it is the same one. */
const stay = aliasedTable(poolEntry, "stay");
const keptBy = (userId: string) => sql<boolean>`exists (
  select 1 from ${poolKeep} join ${poolEntry} as stay on ${stay.id} = ${poolKeep.entryId}
  where ${stay.trackId} = ${poolEntry.trackId} and ${poolKeep.userId} = ${userId})`;

const ORDER_OF: Record<Exclude<PoolOrder, "top" | "forYou">, SQL[]> = {
  new: [desc(poolEntry.startsAt), sql`${poolEntry.id}`],
  ending: [asc(poolEntry.endsAt), sql`${poolEntry.id}`],
};

/** Every track that can be heard now, for a query that orders or filters them. */
const heardNow = () =>
  db()
    .select({
      entryId: poolEntry.id,
      workspaceId: poolEntry.workspaceId,
      genres: poolEntry.genres,
      bpm: track.bpm,
      musicalKey: track.musicalKey,
      msLeft: sql<number>`extract(epoch from ${poolEntry.endsAt} - now()) * 1000`.mapWith(Number),
      workedOutAt: poolChart.workedOutAt,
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
    .leftJoin(poolChart, eq(poolChart.entryId, poolEntry.id))
    .$dynamic();

/** The Top 10, the first place first. A place is the same for everybody, whatever they hid. */
const topTen = (genres: readonly Genre[] | null) =>
  heardNow()
    .where(and(canBeHeard, isNotNull(poolChart.points), genres ? inGenres(genres) : undefined))
    .orderBy(...inChartOrder)
    .limit(CHART_SIZE);

/** The ids of a listener's feed. Outside the Top 10, tracks they do not know come first. */
export async function feedOrder(
  userId: string,
  { order, genres, fit }: FeedView,
): Promise<{ entryIds: string[]; workedOutAt: Date | null }> {
  if (order === "top") {
    const chart = await topTen(genres);
    return {
      entryIds: chart.map((row) => row.entryId),
      workedOutAt: chart[0]?.workedOutAt ?? null,
    };
  }
  const theirs = and(
    canBeHeard,
    sql`not ${hiddenBy(userId)}`,
    genres ? inGenres(genres) : undefined,
  );
  const fitting = <Row extends { bpm: number | null; musicalKey: string | null }>(rows: Row[]) =>
    fit ? rows.filter((row) => fits(fit, row)) : rows;
  if (order === "forYou") {
    const tracks = fitting(await heardNow().where(and(theirs, sql`not ${isOwn(userId)}`)));
    const entryIds = await inOrderForYou(
      userId,
      tracks.map((one) => ({ ...one, genres: knownGenres(one.genres) })),
    );
    return { entryIds: entryIds.slice(0, FEED_LENGTH), workedOutAt: null };
  }
  const sorted = heardNow()
    .where(theirs)
    .orderBy(heardBy(userId), ...ORDER_OF[order]);
  // A key is free text, so what fits is found here and not by the database.
  const rows = fitting(await (fit ? sorted : sorted.limit(FEED_LENGTH))).slice(0, FEED_LENGTH);
  return { entryIds: rows.map((row) => row.entryId), workedOutAt: null };
}

/** Whether the feed offers to leave out what does not mix with a tempo and a key. */
export async function offersFit(): Promise<boolean> {
  return isWorthAFilter(
    await heardNow().where(and(canBeHeard, isNotNull(track.bpm), isNotNull(track.musicalKey))),
  );
}

/** Only for the artist of the track. */
export interface OwnTrackNumbers extends PoolResults {
  /** Its place in the Top 10 of all genres. Null also while nobody sees that. */
  place: number | null;
  /** Leads to their page of it. */
  trackId: string;
  roles: RoleCount<ListenerRole>[];
}

export interface FeedTrack extends PoolTrack {
  /** Null while few people know it. */
  numbers: FeedNumbers | null;
  marks: { like: boolean; wouldPlay: boolean };
  heard: boolean;
  /** Saved for this listener alone, which no artist learns of. */
  kept: boolean;
  /** They reported it and wait for a decision. */
  reported: boolean;
  /** What there is to download, or to ask for. Null: nothing, as on their own track. */
  download: PoolDownloadOffer | null;
  /** Their own track: nothing to press, and all of its numbers. */
  own: OwnTrackNumbers | null;
}

async function rolesOf(entryId: string): Promise<{ role: ListenerRole; listeners: number }[]> {
  return db()
    .select({ role: listenerProfile.role, listeners: countDistinct(poolListen.userId) })
    .from(poolListen)
    .innerJoin(listenerProfile, eq(listenerProfile.userId, poolListen.userId))
    .where(and(eq(poolListen.entryId, entryId), poolListen.played, sql`not ${poolListen.counted}`))
    .groupBy(listenerProfile.role);
}

/**
 * These tracks as this listener sees them, in the order asked for, without the
 * ones that have left. Everything but the three numbers stays on the server
 * unless the track is their own.
 */
export async function feedTracks(
  userId: string,
  entryIds: readonly string[],
): Promise<FeedTrack[]> {
  if (entryIds.length === 0) return [];
  const [tracks, reported, downloads, rows] = await Promise.all([
    poolTracks(entryIds),
    openReportsOf(userId, entryIds),
    downloadOffers(userId, entryIds),
    db()
      .select({
        entryId: poolEntry.id,
        numbers: stayNumbers,
        marks: {
          like: sql<boolean>`${poolReaction.likedAt} is not null`,
          wouldPlay: sql<boolean>`${poolReaction.wouldPlayAt} is not null`,
        },
        heard: heardBy(userId),
        kept: keptBy(userId),
        isOwn: isOwn(userId),
        trackId: poolEntry.trackId,
      })
      .from(poolEntry)
      .leftJoin(
        poolReaction,
        and(eq(poolReaction.entryId, poolEntry.id), eq(poolReaction.userId, userId)),
      )
      .where(inArray(poolEntry.id, [...entryIds])),
  ]);
  const chart = CHART_IS_SHOWN && rows.some((row) => row.isOwn) ? await topTen(null) : [];
  const about = new Map(
    await Promise.all(
      rows.map(async ({ entryId, numbers, isOwn: own, trackId, ...theirs }) => {
        const at = chart.findIndex((row) => row.entryId === entryId);
        return [
          entryId,
          {
            ...theirs,
            reported: reported.has(entryId),
            download: downloads.get(entryId) ?? null,
            numbers: shownNumbers(numbers),
            own: own
              ? {
                  ...numbers,
                  place: at < 0 ? null : at + 1,
                  trackId,
                  roles: rolesShown(await rolesOf(entryId), numbers.listeners),
                }
              : null,
          },
        ] as const;
      }),
    ),
  );
  const byId = new Map(tracks.map((one) => [one.entryId, one]));
  return entryIds.flatMap((entryId) => {
    const [found, more] = [byId.get(entryId), about.get(entryId)];
    return found && more ? [{ ...found, ...more }] : [];
  });
}

/** "Not for me", also on a track that has left. False for a track nobody knows, or their own. */
export async function hideTrack(userId: string, entryId: string): Promise<boolean> {
  return db().transaction(async (tx) => {
    const [listener] = await tx
      .select({ userId: listenerProfile.userId })
      .from(listenerProfile)
      .where(eq(listenerProfile.userId, userId))
      .for("key share");
    if (!listener) return false;
    const [entry] = await tx
      .select({ workspaceId: poolEntry.workspaceId, trackId: poolEntry.trackId })
      .from(poolEntry)
      .where(and(eq(poolEntry.id, entryId), sql`not ${isOwn(userId)}`));
    if (!entry) return false;
    await tx
      .insert(poolHidden)
      .values({ userId, ...entry })
      .onConflictDoNothing();
    return true;
  });
}

/** Brings one track back, or all of them. */
export async function showAgain(userId: string, entryId: string | null): Promise<void> {
  const ofEntry = entryId
    ? inArray(
        poolHidden.trackId,
        db().select({ id: poolEntry.trackId }).from(poolEntry).where(eq(poolEntry.id, entryId)),
      )
    : undefined;
  await db()
    .delete(poolHidden)
    .where(and(eq(poolHidden.userId, userId), ofEntry));
}

/** How many tracks a listener's feed leaves out, for their settings. */
export async function hiddenCount(userId: string): Promise<number> {
  return db().$count(poolHidden, eq(poolHidden.userId, userId));
}
