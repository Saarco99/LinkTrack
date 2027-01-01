import "server-only";
import { and, desc, eq, gte, inArray, lt, or, sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import {
  listenerProfile,
  poolEntry,
  poolFeedTotals,
  poolHidden,
  poolListen,
  poolReaction,
  user,
} from "@/server/db/schema";
import { processState } from "@/lib/process-state";
import { knownGenres } from "@/server/domain/genres";
import {
  apart,
  FEED_MEMORY_DAYS,
  FEED_STEPS,
  feedTotals,
  FITS,
  HEARD_CLIP_MS,
  orderForYou,
  storedTotals,
  totalsFrom,
  type FeedCandidate,
  type FeedStep,
  type FeedTotals,
  type Fit,
} from "@/server/domain/pool-for-you";
import { HEARD_MOST_PERCENT } from "@/server/domain/pool-reactions";
import { voterMailboxOf } from "@/server/repositories/same-mailbox";
import { poolIsOff } from "./listeners";
import { stayGoesOn, today } from "./pool";
import { countsForTrack } from "./pool-chart";

/*
 * What the order of "For you" (domain/pool-for-you.ts) goes by. It reads whole
 * days before today (UTC) and nothing later: so the order stays the same all
 * day without being stored, whatever somebody plays meanwhile.
 */

const at = (step: FeedStep) => sql.raw(String(FEED_STEPS.indexOf(step)));
const since = sql`${today} - ${FEED_MEMORY_DAYS}::int`;
const lately = and(gte(poolListen.day, since), lt(poolListen.day, today));
const onTheScreen = or(poolListen.shown, poolListen.played);
const pressedBeforeToday = sql`least(${poolReaction.likedAt}, ${poolReaction.wouldPlayAt}) at time zone 'utc' < ${today}`;

/** How far one day got, as a place in FEED_STEPS. A press is not in it. */
const stepOfDay = sql`case
  when not ${poolListen.played} then ${at("swiped")}
  when ${poolListen.depth} >= ${HEARD_MOST_PERCENT} then ${at("heardMost")}
  when ${poolListen.wentOn} then ${at("wentOn")}
  when ${poolListen.listenedMs} >= ${HEARD_CLIP_MS} then ${at("heardClip")}
  else ${at("played")} end`;

/** `fitOf` of the domain as a place in FITS: here it would be a row for each person. */
const fitAt = (fit: Fit) => sql.raw(String(FITS.indexOf(fit)));
const fit = sql`case
  when cardinality(${listenerProfile.genres}) = 0 then ${fitAt("partly")}
  when ${poolEntry.genres}[1] = any(${listenerProfile.genres}) then ${fitAt("main")}
  when ${poolEntry.genres} && ${listenerProfile.genres} then ${fitAt("partly")}
  else ${fitAt("other")} end`;

/** What listeners who count (pool-chart.ts) did with the tracks that are in the pool. */
export async function readFeedTotals(): Promise<FeedTotals> {
  const heard = db()
    .$with("heard")
    .as(
      db()
        .select({
          entryId: poolListen.entryId,
          userId: poolListen.userId,
          step: sql<number>`max(${stepOfDay})`.as("step"),
        })
        .from(poolListen)
        .where(
          and(
            lately,
            inArray(
              poolListen.entryId,
              db().select({ id: poolEntry.id }).from(poolEntry).where(stayGoesOn),
            ),
          ),
        )
        .groupBy(poolListen.entryId, poolListen.userId)
        // The page reports what it played; the bytes are what the server saw
        // itself. Around midnight the two are on different days.
        .having(sql`bool_or(${onTheScreen}) and sum(${poolListen.bytesServed}) > 0`),
    );
  const mailbox = voterMailboxOf(user.email);
  const people = db()
    .$with("people")
    .as(
      db()
        .with(heard)
        .select({
          entryId: heard.entryId,
          fit: sql<number>`max(${fit})`.as("fit"),
          value:
            sql<number>`max(case when ${pressedBeforeToday} then ${at("pressed")} else ${heard.step} end)
            / ${at("pressed")}::float8`.as("value"),
        })
        .from(heard)
        .innerJoin(poolEntry, eq(poolEntry.id, heard.entryId))
        .innerJoin(user, eq(user.id, heard.userId))
        .innerJoin(listenerProfile, eq(listenerProfile.userId, heard.userId))
        .leftJoin(
          poolReaction,
          and(eq(poolReaction.entryId, heard.entryId), eq(poolReaction.userId, heard.userId)),
        )
        .where(countsForTrack(mailbox))
        .groupBy(heard.entryId, mailbox),
    );
  const rows = await db()
    .with(people)
    .select({
      entryId: people.entryId,
      fit: people.fit,
      listeners: sql<number>`count(*)`.mapWith(Number),
      values: sql<number>`sum(${people.value})`.mapWith(Number),
    })
    .from(people)
    .groupBy(people.entryId, people.fit);
  return feedTotals(rows.map((row) => ({ ...row, fit: FITS[row.fit] ?? "other" })));
}

/**
 * Adds them up for today, when that is not done yet, and returns for how many
 * tracks. The worker does this: with many listeners it takes seconds, and
 * nobody should wait for it. Null: there was nothing to do.
 */
export async function workOutFeedTotals(): Promise<number | null> {
  if (poolIsOff()) {
    await db().delete(poolFeedTotals);
    return null;
  }
  // Asked once: past midnight the sum may miss the last day, and then it has to
  // stay under the old one, so that the next run adds up again.
  const { rows } = await db().execute<{ day: string }>(sql`select ${today}::text as day`);
  const day = rows[0]!.day;
  const [done] = await db()
    .select({ day: poolFeedTotals.day })
    .from(poolFeedTotals)
    .where(eq(poolFeedTotals.day, day));
  if (done) return null;
  const totals = await readFeedTotals();
  await db().transaction(async (tx) => {
    // A second worker did the same a moment ago.
    await tx
      .insert(poolFeedTotals)
      .values({ day, totals: storedTotals(totals) })
      .onConflictDoNothing();
    await tx.delete(poolFeedTotals).where(lt(poolFeedTotals.day, day));
  });
  return totals.tracks.size;
}

/** How long the totals of an earlier day do before this process looks for newer ones. */
const LOOKS_AGAIN_MS = 60_000;
const DAY_MS = 86_400_000;

const kept = processState("pool-feed-totals", () => ({
  /** Until then they are not read again. */
  until: 0,
  totals: Promise.resolve(feedTotals([])),
}));
/** For tests, which live more than one day. */
export function forgetFeedTotals(): void {
  kept.until = 0;
}

/**
 * The newest totals there are. They are the same for everybody and for the
 * whole day, so each process reads them once a day. Right after midnight they
 * are those of the day before. Without any, every track counts as new.
 */
function totalsAt(now: Date): Promise<FeedTotals> {
  if (now.getTime() < kept.until) return kept.totals;
  kept.until = now.getTime() + LOOKS_AGAIN_MS;
  kept.totals = (async () => {
    const [row] = await db()
      .select()
      .from(poolFeedTotals)
      .orderBy(desc(poolFeedTotals.day))
      .limit(1);
    if (!row) return feedTotals([]);
    const ends = Date.parse(row.day) + DAY_MS;
    if (ends > now.getTime()) kept.until = ends;
    return totalsFrom(row.totals);
  })();
  kept.totals.catch(() => {
    // Asked again by the next one.
    kept.until = 0;
  });
  return kept.totals;
}

/**
 * These tracks in the order for one listener: a new one each day. What they
 * had on the screen today comes after the rest, for the next visit.
 */
export async function inOrderForYou(
  userId: string,
  tracks: readonly Pick<FeedCandidate, "entryId" | "workspaceId" | "genres" | "msLeft">[],
  now = new Date(),
): Promise<string[]> {
  const day = now.toISOString().slice(0, 10);
  const [totals, [profile], own, hidden, shownToday] = await Promise.all([
    totalsAt(now),
    db()
      .select({ genres: listenerProfile.genres, learns: listenerProfile.feedLearns })
      .from(listenerProfile)
      .where(eq(listenerProfile.userId, userId)),
    db()
      .select({
        entryId: poolListen.entryId,
        genres: poolEntry.genres,
        step: sql<number>`max(case when ${pressedBeforeToday} then ${at("pressed")} else ${stepOfDay} end)`.mapWith(
          Number,
        ),
        daysAgo: sql<number>`${today} - max(${poolListen.day})`.mapWith(Number),
      })
      .from(poolListen)
      .innerJoin(poolEntry, eq(poolEntry.id, poolListen.entryId))
      .leftJoin(
        poolReaction,
        and(
          eq(poolReaction.entryId, poolListen.entryId),
          eq(poolReaction.userId, poolListen.userId),
        ),
      )
      .where(and(eq(poolListen.userId, userId), lately, onTheScreen))
      .groupBy(poolListen.entryId, poolEntry.genres),
    db()
      .select({ trackId: poolEntry.trackId, entryId: poolEntry.id, genres: poolEntry.genres })
      .from(poolHidden)
      .innerJoin(poolEntry, eq(poolEntry.trackId, poolHidden.trackId))
      .where(
        and(
          eq(poolHidden.userId, userId),
          sql`(${poolHidden.createdAt} at time zone 'utc')::date between ${since} and ${today} - 1`,
        ),
      )
      .orderBy(desc(poolEntry.startsAt)),
    db()
      .select({ entryId: poolListen.entryId })
      .from(poolListen)
      .where(and(eq(poolListen.userId, userId), eq(poolListen.day, today), onTheScreen)),
  ]);
  const steps = own.map((one) => ({ ...one, step: FEED_STEPS[one.step] ?? "swiped" }));
  const isHidden = new Set(hidden.map((one) => one.entryId));
  const learnedFrom = [
    ...steps.filter((one) => !isHidden.has(one.entryId)),
    // Said once, also of a track that was in the pool several times.
    ...[...new Map(hidden.map((one) => [one.trackId, one])).values()].map((one) => ({
      ...one,
      step: "swiped" as const,
    })),
  ];
  // Counted from the start of the day, so that the order is the same all day.
  const dayMs = now.getTime() - Date.parse(day);
  const order = orderForYou({
    tracks: tracks.map((track) => ({
      ...track,
      msLeft: track.msLeft + dayMs,
      ...(totals.tracks.get(track.entryId) ?? { shown: 0, surplus: 0 }),
    })),
    usual: totals.usual,
    picked: knownGenres(profile?.genres ?? []),
    own: profile?.learns
      ? learnedFrom.flatMap(({ genres, step }) => {
          const [mainGenre] = knownGenres(genres);
          return mainGenre ? [{ mainGenre, step }] : [];
        })
      : [],
    known: new Map(steps.map(({ entryId, daysAgo, step }) => [entryId, { daysAgo, step }])),
    seed: `${userId} ${day}`,
  });
  const seen = new Set(shownToday.map((one) => one.entryId));
  const artistOf = new Map(tracks.map((track) => [track.entryId, track.workspaceId]));
  const lastSeen = [
    ...order.filter((entryId) => !seen.has(entryId)),
    ...order.filter((entryId) => seen.has(entryId)),
  ].map((entryId) => ({ entryId, workspaceId: artistOf.get(entryId) ?? entryId }));
  return apart(lastSeen).map((one) => one.entryId);
}

/** Off, nothing is kept of what they only swiped past, also not of the past days. */
export async function setFeedLearns(userId: string, on: boolean): Promise<void> {
  await db().transaction(async (tx) => {
    // Listening that is being saved now is waited for. The update alone would
    // not wait: it lets the lock of `lockForListener` be.
    await tx
      .select({ userId: listenerProfile.userId })
      .from(listenerProfile)
      .where(eq(listenerProfile.userId, userId))
      .for("update");
    await tx
      .update(listenerProfile)
      .set({ feedLearns: on })
      .where(eq(listenerProfile.userId, userId));
    if (on) return;
    await tx
      .update(poolListen)
      .set({ shown: false })
      .where(and(eq(poolListen.userId, userId), poolListen.shown));
  });
}
