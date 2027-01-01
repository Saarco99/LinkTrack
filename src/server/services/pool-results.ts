import "server-only";
import { and, desc, eq, inArray, isNotNull, not, sql } from "drizzle-orm";
import { verifyListenSession } from "@/server/crypto/listening";
import { db } from "@/server/db/client";
import {
  listenerProfile,
  poolEntry,
  poolListen,
  poolReaction,
  track,
  trackAudio,
  workspaceMember,
} from "@/server/db/schema";
import {
  beaconSchema,
  depthPercent,
  listeningWallClockMs,
  planBeacon,
  type ListenMilestone,
} from "@/server/domain/listening/beacon";
import { DEPTH_MILESTONES } from "@/server/domain/listening/depth";
import { planHeard } from "@/server/domain/listening/heard";
import { heardAnotherVersion } from "@/server/domain/listening/heat-map";
import { countsAsPlay } from "@/server/domain/listening/play";
import { SHOWN_FROM_MS } from "@/server/domain/pool-for-you";
import { HEARD_MOST_PERCENT, type PoolReaction } from "@/server/domain/pool-reactions";
import { addToCurves } from "./pool-curves";
import { canBeHeard, listenersOfStay, listensOfStay as listens } from "./pool";

/*
 * What listeners do with tracks in the pool, and the numbers an artist gets
 * from it (ADR-0007). An artist never sees who, and their own account counts
 * for nothing.
 */

type Transaction = Parameters<Parameters<ReturnType<typeof db>["transaction"]>[0]>[0];

export const isOwn = (userId: string) => sql<boolean>`exists (
  select 1 from ${workspaceMember}
  where ${workspaceMember.workspaceId} = ${poolEntry.workspaceId}
    and ${workspaceMember.userId} = ${userId})`;

/**
 * A track this listener can hear now and that is not their own. Holds their
 * listener side, so that leaving the pool waits and nothing is saved after it.
 */
export async function lockForListener(tx: Transaction, userId: string, entryId: string) {
  const [listener] = await tx
    .select({ feedLearns: listenerProfile.feedLearns })
    .from(listenerProfile)
    .where(eq(listenerProfile.userId, userId))
    .for("key share");
  if (!listener) return null;
  const [entry] = await tx
    .select({
      workspaceId: poolEntry.workspaceId,
      takesMessages: poolEntry.takesMessages,
      downloads: poolEntry.downloads,
      durationMs: trackAudio.durationMs,
      audioId: trackAudio.id,
      clipStart: poolEntry.clipStartSeconds,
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
    .where(and(eq(poolEntry.id, entryId), canBeHeard, sql`not ${isOwn(userId)}`));
  return entry ? { ...entry, ...listener } : null;
}

/** The milestones that a stored day stands for, for the rules in planBeacon. */
const recordedOf = (row: { played: boolean; depth: number }): Set<ListenMilestone> =>
  new Set<ListenMilestone>([
    // Opening the page says nothing about a track.
    "page_view",
    ...(row.played ? (["play_start"] as const) : []),
    ...DEPTH_MILESTONES.map(([, milestone]) => milestone).filter(
      (milestone) => depthPercent([milestone]) <= row.depth,
    ),
  ]);

/**
 * Listening that the pool's page reports. The same rules as on a listening
 * page (planBeacon), with one row per listener, track and day in place of a
 * visit: the longest visit of the day counts. A visit belongs to the day (UTC)
 * its page was opened, also when it goes on past midnight: the page reports a
 * play once and its time as a total. Silent about what it refuses.
 */
export async function recordPoolBeacon(input: {
  userId: string;
  body: unknown;
  now?: Date;
}): Promise<void> {
  const { userId, now = new Date() } = input;
  const beacon = beaconSchema.safeParse(input.body);
  if (!beacon.success || beacon.data.track === undefined) return;
  const { sid, track: entryId, ...report } = beacon.data;
  const claim = verifyListenSession(sid, userId, now);
  if (!claim) return;
  const day = claim.issuedAt.toISOString().slice(0, 10);
  await db().transaction(async (tx) => {
    const entry = await lockForListener(tx, userId, entryId);
    if (!entry) return;
    /** What this report adds to a day, or null when that is nothing. */
    const addedTo = (row: {
      listenedMs: number;
      played: boolean;
      depth: number;
      wentOn: boolean;
      shown: boolean;
    }) => {
      const recorded = recordedOf(row);
      const plan = planBeacon(report, {
        sessionExists: true,
        recorded,
        sessionListenedMs: row.listenedMs,
        issuedAt: claim.issuedAt,
        now,
        trackDurationMs: entry.durationMs,
      });
      if (!plan.accepted) return null;
      const reached = new Set([...recorded, ...plan.newEvents]);
      const played = reached.has("play_start");
      const wentOn = row.wentOn || (played && report.wentOn === true);
      const wasShown =
        report.listenedMs >= SHOWN_FROM_MS &&
        report.listenedMs <= listeningWallClockMs(claim.issuedAt, now);
      const shown = row.shown || (entry.feedLearns && wasShown);
      const nothingNew = plan.newEvents.length + plan.listenedDeltaMs === 0;
      if (nothingNew && wentOn === row.wentOn && shown === row.shown) return null;
      return { listenedMs: plan.listenedMs, played, depth: depthPercent(reached), wentOn, shown };
    };
    const thatDay = and(
      eq(poolListen.entryId, entryId),
      eq(poolListen.userId, userId),
      eq(poolListen.day, day),
    );
    const lockRow = async () =>
      (await tx.select().from(poolListen).where(thatDay).for("update")).at(0);
    let row = await lockRow();
    if (!row) {
      const nothing = { listenedMs: 0, played: false, depth: 0, wentOn: false, shown: false };
      if (!addedTo(nothing)) return;
      await tx
        .insert(poolListen)
        .values({ entryId, workspaceId: entry.workspaceId, userId, day })
        .onConflictDoNothing();
      row = await lockRow();
    }
    const added = row && addedTo(row);
    if (added) await tx.update(poolListen).set(added).where(thatDay);
    if (!row || !report.stopped || !(added ?? row).played) return;
    const runs = planHeard(report.heard, {
      played: countsAsPlay(report.listenedMs),
      reportedListenedMs: report.listenedMs,
      wallClockMs: listeningWallClockMs(claim.issuedAt, now),
      trackDurationMs: entry.durationMs,
      storedWeightMs: 0,
    });
    if (runs === null || entry.durationMs === null) return;
    // A page that was open since before a new upload played the old one.
    const sound = { runs, lengthMs: report.heardLengthMs };
    if (heardAnotherVersion(sound, entry.durationMs)) return;
    const wentOn = report.wentOn === true;
    await addToCurves(tx, { ...entry, entryId, userId, day, runs, wentOn });
  });
}

const PRESSED_AT = {
  like: poolReaction.likedAt,
  wouldPlay: poolReaction.wouldPlayAt,
} satisfies Record<PoolReaction, unknown>;
const FIELD_OF = { like: "likedAt", wouldPlay: "wouldPlayAt" } as const;
const OTHER: Record<PoolReaction, PoolReaction> = { like: "wouldPlay", wouldPlay: "like" };

/**
 * What a listener pressed, they can always take back: also when the track has
 * left the pool, the pool is closed, or they are blocked. A row with nothing
 * else in it goes.
 */
async function takeBack(userId: string, entryId: string, reaction: PoolReaction): Promise<void> {
  const theirs = and(eq(poolReaction.entryId, entryId), eq(poolReaction.userId, userId));
  const hasOther = isNotNull(PRESSED_AT[OTHER[reaction]]);
  await db().transaction(async (tx) => {
    // Leaving the pool adds the presses to the totals; it waits for this one.
    await tx
      .select({ userId: listenerProfile.userId })
      .from(listenerProfile)
      .where(eq(listenerProfile.userId, userId))
      .for("key share");
    // Two taken back at once wait for each other, and the later one sees what is left.
    await tx
      .select({ entryId: poolReaction.entryId })
      .from(poolReaction)
      .where(theirs)
      .for("update");
    await tx.delete(poolReaction).where(and(theirs, not(hasOther)));
    await tx
      .update(poolReaction)
      .set({ [FIELD_OF[reaction]]: null })
      .where(and(theirs, hasOther));
  });
}

/** Presses a button, or takes the press back. False when the track cannot be heard, or is their own. */
export async function reactInPool(input: {
  userId: string;
  entryId: string;
  reaction: PoolReaction;
  on: boolean;
}): Promise<boolean> {
  const { userId, entryId, reaction, on } = input;
  if (!on) {
    await takeBack(userId, entryId, reaction);
    return true;
  }
  const field = FIELD_OF[reaction];
  return db().transaction(async (tx) => {
    const entry = await lockForListener(tx, userId, entryId);
    if (!entry) return false;
    await tx
      .insert(poolReaction)
      .values({ entryId, workspaceId: entry.workspaceId, userId, [field]: sql`now()` })
      .onConflictDoUpdate({
        target: [poolReaction.entryId, poolReaction.userId],
        // A second press of the same kind keeps the first moment.
        set: { [field]: sql`coalesce(${PRESSED_AT[reaction]}, now())` },
      });
    return true;
  });
}

export interface ListenerMarks {
  like: boolean;
  wouldPlay: boolean;
  /** Their own track: nothing to press, and nothing counts. */
  own: boolean;
}

/** What this listener pressed on these tracks, and which of them are their own. */
export async function marksOf(
  userId: string,
  entryIds: readonly string[],
): Promise<Map<string, ListenerMarks>> {
  if (entryIds.length === 0) return new Map();
  const rows = await db()
    .select({
      entryId: poolEntry.id,
      like: sql<boolean>`${poolReaction.likedAt} is not null`,
      wouldPlay: sql<boolean>`${poolReaction.wouldPlayAt} is not null`,
      own: isOwn(userId),
    })
    .from(poolEntry)
    .leftJoin(
      poolReaction,
      and(eq(poolReaction.entryId, poolEntry.id), eq(poolReaction.userId, userId)),
    )
    .where(inArray(poolEntry.id, [...entryIds]));
  return new Map(rows.map(({ entryId, ...marks }) => [entryId, marks]));
}

export interface PoolResults {
  /** People who played it: more than 5 seconds. */
  listeners: number;
  /** One for each listener and day. */
  plays: number;
  /** People who heard three quarters or more. */
  heardMost: number;
  /** People who heard more than 5 seconds of the full track, and not only its short. */
  wentOn: number;
  likes: number;
  wouldPlay: number;
}

const heardMost = sql`${poolListen.depth} >= ${HEARD_MOST_PERCENT}`;
const whole = (value: ReturnType<typeof sql>) => sql<number>`(${value})::int`.mapWith(Number);

const reactions = sql`from ${poolReaction} where ${poolReaction.entryId} = ${poolEntry.id}`;

/** The numbers of a stay, for a query on pool_entry. Listeners who left are in the `gone_*` totals. */
export const stayNumbers = {
  listeners: listenersOfStay,
  plays: whole(sql`${poolEntry.gonePlays} + (select count(*) ${listens})`),
  heardMost: whole(
    sql`${poolEntry.goneHeardMost} + (select count(distinct ${poolListen.userId}) ${listens} and ${heardMost})`,
  ),
  wentOn: whole(
    sql`${poolEntry.goneWentOn} + (select count(distinct ${poolListen.userId}) ${listens} and ${poolListen.wentOn})`,
  ),
  likes: whole(sql`${poolEntry.goneLikes} + (select count(${poolReaction.likedAt}) ${reactions})`),
  wouldPlay: whole(
    sql`${poolEntry.goneWouldPlay} + (select count(${poolReaction.wouldPlayAt}) ${reactions})`,
  ),
};

/** The numbers of a track's newest stay in the pool; null when it was never in. */
export async function poolResults(
  workspaceId: string,
  trackId: string,
): Promise<PoolResults | null> {
  const [row] = await db()
    .select(stayNumbers)
    .from(poolEntry)
    .where(and(eq(poolEntry.workspaceId, workspaceId), eq(poolEntry.trackId, trackId)))
    .orderBy(desc(poolEntry.startsAt), desc(poolEntry.createdAt))
    .limit(1);
  return row ?? null;
}
