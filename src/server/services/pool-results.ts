import "server-only";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { verifyListenSession } from "@/server/crypto/listening";
import { db } from "@/server/db/client";
import {
  listenerProfile,
  poolBlock,
  poolEntry,
  poolListen,
  poolReaction,
  poolReport,
  track,
  trackAudio,
  user,
  workspaceMember,
} from "@/server/db/schema";
import {
  beaconSchema,
  depthPercent,
  planBeacon,
  type ListenMilestone,
} from "@/server/domain/listening/beacon";
import { DEPTH_MILESTONES } from "@/server/domain/listening/depth";
import type { ListenerRole } from "@/server/domain/listener-profile";
import { HEARD_MOST_PERCENT, type PoolReaction } from "@/server/domain/pool-reactions";
import { canBeHeard, titleForListener } from "./pool";

/*
 * What listeners do with tracks in the pool, and the numbers an artist gets
 * from it (ADR-0007). An artist sees who only when the listener wrote to them or
 * lets them make contact, and their own account counts for nothing.
 */

type Transaction = Parameters<Parameters<ReturnType<typeof db>["transaction"]>[0]>[0];

const isOwn = (userId: string) => sql<boolean>`exists (
  select 1 from ${workspaceMember}
  where ${workspaceMember.workspaceId} = ${poolEntry.workspaceId}
    and ${workspaceMember.userId} = ${userId})`;

/**
 * A track this listener can hear now and that is not their own. Holds their
 * listener side, so that leaving the pool waits and nothing is saved after it.
 */
async function lockForListener(tx: Transaction, userId: string, entryId: string) {
  const [listener] = await tx
    .select({ userId: listenerProfile.userId })
    .from(listenerProfile)
    .where(eq(listenerProfile.userId, userId))
    .for("key share");
  if (!listener) return null;
  const [entry] = await tx
    .select({ workspaceId: poolEntry.workspaceId, durationMs: trackAudio.durationMs })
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
  return entry ?? null;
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
    const addedTo = (row: { listenedMs: number; played: boolean; depth: number }) => {
      const recorded = recordedOf(row);
      const plan = planBeacon(report, {
        sessionExists: true,
        recorded,
        sessionListenedMs: row.listenedMs,
        issuedAt: claim.issuedAt,
        now,
        trackDurationMs: entry.durationMs,
      });
      const nothingNew = plan.accepted && plan.newEvents.length + plan.listenedDeltaMs === 0;
      if (!plan.accepted || nothingNew) return null;
      const reached = new Set([...recorded, ...plan.newEvents]);
      return {
        listenedMs: plan.listenedMs,
        played: reached.has("play_start"),
        depth: depthPercent(reached),
      };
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
      // A few seconds are no reason for a row.
      if (!addedTo({ listenedMs: 0, played: false, depth: 0 })) return;
      await tx
        .insert(poolListen)
        .values({ entryId, workspaceId: entry.workspaceId, userId, day })
        .onConflictDoNothing();
      row = await lockRow();
    }
    const added = row && addedTo(row);
    if (added) await tx.update(poolListen).set(added).where(thatDay);
  });
}

/** What a row of pool_reaction can hold; without any of it the row goes. */
const KEPT = {
  likedAt: poolReaction.likedAt,
  wouldPlayAt: poolReaction.wouldPlayAt,
  contactAt: poolReaction.contactAt,
  comment: poolReaction.comment,
  commentRemovedAt: poolReaction.commentRemovedAt,
};
const FIELD_OF = { like: "likedAt", wouldPlay: "wouldPlayAt", contact: "contactAt" } as const;

/** Empties some columns of one listener's row, or deletes the row when nothing else is in it. */
async function clearReaction(
  tx: Transaction,
  key: { userId: string; entryId: string },
  field: keyof typeof KEPT,
): Promise<void> {
  const theirs = and(eq(poolReaction.entryId, key.entryId), eq(poolReaction.userId, key.userId));
  const others = Object.entries(KEPT).flatMap(([name, column]) => (name === field ? [] : [column]));
  const hasMore = sql`num_nonnulls(${sql.join(others, sql`, `)}) > 0`;
  // Two taken back at once wait for each other, and the later one sees what is left.
  await tx.select({ id: poolReaction.id }).from(poolReaction).where(theirs).for("update");
  await tx.delete(poolReaction).where(and(theirs, sql`not ${hasMore}`));
  await tx
    .update(poolReaction)
    .set({ [field]: null, ...(field === "comment" ? { commentedAt: null } : {}) })
    .where(and(theirs, hasMore));
}

/**
 * What a listener gave, they can always take back: also when the track has left
 * the pool, the pool is closed, or they are blocked.
 */
async function takeBack(
  key: { userId: string; entryId: string },
  field: keyof typeof KEPT,
): Promise<void> {
  await db().transaction(async (tx) => {
    // Leaving the pool adds the presses to the totals; it waits for this one.
    await tx
      .select({ userId: listenerProfile.userId })
      .from(listenerProfile)
      .where(eq(listenerProfile.userId, key.userId))
      .for("key share");
    await clearReaction(tx, key, field);
  });
}

/** Presses a button, or takes the press back. False when the track cannot be heard, or is their own. */
export async function reactInPool(input: {
  userId: string;
  entryId: string;
  reaction: PoolReaction | "contact";
  on: boolean;
}): Promise<boolean> {
  const { userId, entryId, on } = input;
  const field = FIELD_OF[input.reaction];
  if (!on) {
    await takeBack({ userId, entryId }, field);
    return true;
  }
  return db().transaction(async (tx) => {
    const entry = await lockForListener(tx, userId, entryId);
    if (!entry) return false;
    await tx
      .insert(poolReaction)
      .values({ entryId, workspaceId: entry.workspaceId, userId, [field]: sql`now()` })
      .onConflictDoUpdate({
        target: [poolReaction.entryId, poolReaction.userId],
        // A second press of the same kind keeps the first moment.
        set: { [field]: sql`coalesce(${KEPT[field]}, now())` },
      });
    return true;
  });
}

/** Saves the words to the artist, or deletes them with an empty text. "removed": an admin deleted some before. */
export async function writeToArtist(input: {
  userId: string;
  entryId: string;
  comment: string | null;
}): Promise<"saved" | "gone" | "removed"> {
  const { userId, entryId, comment } = input;
  if (comment === null) {
    await takeBack({ userId, entryId }, "comment");
    return "saved";
  }
  return db().transaction(async (tx) => {
    const entry = await lockForListener(tx, userId, entryId);
    if (!entry) return "gone";
    const words = { comment, commentedAt: sql`now()` };
    const saved = await tx
      .insert(poolReaction)
      .values({ entryId, workspaceId: entry.workspaceId, userId, ...words })
      .onConflictDoUpdate({
        target: [poolReaction.entryId, poolReaction.userId],
        set: words,
        setWhere: isNull(poolReaction.commentRemovedAt),
      })
      .returning({ id: poolReaction.id });
    return saved.length > 0 ? "saved" : "removed";
  });
}

export interface ListenerMarks {
  like: boolean;
  wouldPlay: boolean;
  /** The artist may write to them. */
  contact: boolean;
  comment: string | null;
  commentRemoved: boolean;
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
      contact: sql<boolean>`${poolReaction.contactAt} is not null`,
      comment: poolReaction.comment,
      commentRemoved: sql<boolean>`${poolReaction.commentRemovedAt} is not null`,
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
  likes: number;
  wouldPlay: number;
}

const heardMost = sql`${poolListen.depth} >= ${HEARD_MOST_PERCENT}`;
const whole = (value: ReturnType<typeof sql>) => sql<number>`(${value})::int`.mapWith(Number);

/** The numbers of a track's newest stay in the pool; null when it was never in. */
export async function poolResults(
  workspaceId: string,
  trackId: string,
): Promise<PoolResults | null> {
  const listens = sql`from ${poolListen} where ${poolListen.entryId} = ${poolEntry.id} and ${poolListen.played} and not ${poolListen.counted}`;
  const reactions = sql`from ${poolReaction} where ${poolReaction.entryId} = ${poolEntry.id}`;
  const [row] = await db()
    .select({
      listeners: whole(
        sql`${poolEntry.goneListeners} + (select count(distinct ${poolListen.userId}) ${listens})`,
      ),
      plays: whole(sql`${poolEntry.gonePlays} + (select count(*) ${listens})`),
      heardMost: whole(
        sql`${poolEntry.goneHeardMost} + (select count(distinct ${poolListen.userId}) ${listens} and ${heardMost})`,
      ),
      likes: whole(
        sql`${poolEntry.goneLikes} + (select count(${poolReaction.likedAt}) ${reactions})`,
      ),
      wouldPlay: whole(
        sql`${poolEntry.goneWouldPlay} + (select count(${poolReaction.wouldPlayAt}) ${reactions})`,
      ),
    })
    .from(poolEntry)
    .where(and(eq(poolEntry.workspaceId, workspaceId), eq(poolEntry.trackId, trackId)))
    .orderBy(desc(poolEntry.startsAt), desc(poolEntry.createdAt))
    .limit(1);
  return row ?? null;
}

const showsThemselves = sql`num_nonnulls(${poolReaction.comment}, ${poolReaction.contactAt}) > 0`;

/** What artists got from this listener, for the listener's settings. Newest stay first. */
export async function shownToArtists(
  userId: string,
): Promise<{ entryId: string; track: string | null; contact: boolean; comment: string | null }[]> {
  return db()
    .select({
      entryId: poolEntry.id,
      track: titleForListener,
      contact: sql<boolean>`${poolReaction.contactAt} is not null`,
      comment: poolReaction.comment,
    })
    .from(poolReaction)
    .innerJoin(poolEntry, eq(poolEntry.id, poolReaction.entryId))
    .innerJoin(track, eq(track.id, poolEntry.trackId))
    .leftJoin(trackAudio, eq(trackAudio.trackId, track.id))
    .where(and(eq(poolReaction.userId, userId), showsThemselves))
    .orderBy(desc(poolEntry.startsAt), poolEntry.id);
}

export interface ListenerNote {
  /** Names the note on the artist's page; nothing leads from it to the account. */
  id: string;
  name: string;
  role: ListenerRole;
  comment: string | null;
  /** Only while the listener lets this artist contact them. */
  email: string | null;
  at: Date;
  /** The artist reported the comment and waits for a decision. */
  reported: boolean;
}

/** Newest first; more than anybody reads on one page. */
export const NOTES_SHOWN = 100;

/**
 * Listeners who chose to show themselves to the artist on the newest stay: with
 * a comment, or with "Let this artist contact me". Nobody else is ever named,
 * and nobody who is blocked or suspended.
 */
export async function notesForArtist(
  workspaceId: string,
  trackId: string,
): Promise<ListenerNote[]> {
  const newest = db()
    .select({ id: poolEntry.id })
    .from(poolEntry)
    .where(and(eq(poolEntry.workspaceId, workspaceId), eq(poolEntry.trackId, trackId)))
    .orderBy(desc(poolEntry.startsAt), desc(poolEntry.createdAt))
    .limit(1);
  const at = sql<Date>`greatest(${poolReaction.commentedAt}, ${poolReaction.contactAt})`.mapWith(
    poolReaction.contactAt,
  );
  return db()
    .select({
      id: poolReaction.id,
      name: listenerProfile.publicName,
      role: listenerProfile.role,
      comment: poolReaction.comment,
      email: sql<
        string | null
      >`case when ${poolReaction.contactAt} is not null then ${user.email} end`,
      at,
      reported: sql<boolean>`exists (
        select 1 from ${poolReport}
        where ${poolReport.entryId} = ${poolReaction.entryId}
          and ${poolReport.commentUserId} = ${poolReaction.userId}
          and ${poolReport.aboutComment} and ${poolReport.decidedAt} is null)`,
    })
    .from(poolReaction)
    .innerJoin(listenerProfile, eq(listenerProfile.userId, poolReaction.userId))
    .innerJoin(user, eq(user.id, poolReaction.userId))
    .where(
      and(
        eq(poolReaction.workspaceId, workspaceId),
        inArray(poolReaction.entryId, newest),
        showsThemselves,
        isNull(user.suspendedAt),
        sql`not exists (select 1 from ${poolBlock} where ${poolBlock.userId} = ${user.id})`,
      ),
    )
    .orderBy(desc(at), poolReaction.id)
    .limit(NOTES_SHOWN);
}
