import "server-only";
import { and, count, desc, eq, gte, ne, notExists, sql, sum } from "drizzle-orm";
import { processState } from "@/lib/process-state";
import { db } from "@/server/db/client";
import { listenerProfile, poolBlock, poolListen, user } from "@/server/db/schema";
import { AUDIO_CONTENT_TYPES } from "@/server/domain/audio";
import { ENTRY_BYTES_A_DAY, LISTENER_BYTES_A_DAY } from "@/server/domain/pool";
import {
  FULL_FROM_BYTES,
  fullTrackAccess,
  HEAVY_TRACKS,
  LOADS_KEPT_DAYS,
  nextPiece,
  paceOf,
  PROMISE_VERSION,
  type Ahead,
  type FullTrackAccess,
  type Pace,
} from "@/server/domain/pool-full-track";
import { counted, unavailableResponse } from "./listening-media";
import { poolBlockReason } from "./listeners";
import { openEntry, today, tooMany } from "./pool";
import { audioResponse } from "./track-audio";

/*
 * The sound of the track pool: which part somebody gets, how fast, and how
 * much in a day. The rules are in domain/pool-full-track.ts.
 */

/**
 * What a listener may hear besides the shorts, or null without a listener
 * side. With an entry, what they already got of that one does not count
 * against them: nobody loses the track they are in the middle of.
 */
export async function readFullTrackAccess(
  userId: string,
  entryId?: string,
): Promise<FullTrackAccess | null> {
  const [[listener], [full]] = await Promise.all([
    db()
      .select({ signedUpAt: user.createdAt, promiseVersion: listenerProfile.promiseVersion })
      .from(listenerProfile)
      .innerJoin(user, eq(user.id, listenerProfile.userId))
      .where(eq(listenerProfile.userId, userId)),
    db()
      .select({ tracks: count() })
      .from(poolListen)
      .where(
        and(
          eq(poolListen.userId, userId),
          eq(poolListen.day, today),
          gte(poolListen.fullBytes, FULL_FROM_BYTES),
          entryId === undefined ? undefined : ne(poolListen.entryId, entryId),
        ),
      ),
  ]);
  if (!listener) return null;
  return fullTrackAccess({ ...listener, fullTracksToday: full?.tracks ?? 0 }, new Date());
}

/** The listener agreed not to record what they hear, and not to pass it on. */
export async function agreeToPromise(userId: string): Promise<void> {
  await db()
    .update(listenerProfile)
    .set({ promiseVersion: PROMISE_VERSION, promisedAt: sql`now()` })
    .where(eq(listenerProfile.userId, userId));
}

/** What went out today, of this stay to everybody and to this listener. */
async function servedToday(entryId: string, userId: string) {
  const bytes = sum(poolListen.bytesServed).mapWith(Number);
  const [[entry], [listener], [both]] = await Promise.all([
    db()
      .select({ bytes })
      .from(poolListen)
      .where(and(eq(poolListen.entryId, entryId), eq(poolListen.day, today))),
    db()
      .select({ bytes })
      .from(poolListen)
      .where(and(eq(poolListen.userId, userId), eq(poolListen.day, today))),
    db()
      .select({ bytes: poolListen.fullBytes })
      .from(poolListen)
      .where(
        and(
          eq(poolListen.entryId, entryId),
          eq(poolListen.userId, userId),
          eq(poolListen.day, today),
        ),
      ),
  ]);
  return {
    isTooMuch:
      (listener?.bytes ?? 0) >= LISTENER_BYTES_A_DAY || (entry?.bytes ?? 0) >= ENTRY_BYTES_A_DAY,
    ofTheFullTrack: both?.bytes ?? 0,
  };
}

async function addPoolBytes(
  row: { entryId: string; workspaceId: string; userId: string },
  bytes: number,
  isShort: boolean,
): Promise<void> {
  const fullBytes = isShort ? 0 : bytes;
  await db()
    .insert(poolListen)
    .values({ ...row, day: today, bytesServed: bytes, fullBytes })
    .onConflictDoUpdate({
      target: [poolListen.entryId, poolListen.userId, poolListen.day],
      set: {
        bytesServed: sql`${poolListen.bytesServed} + excluded.bytes_served`,
        fullBytes: sql`${poolListen.fullBytes} + excluded.full_bytes`,
      },
    });
}

/**
 * Answers one listener has open. Bytes are added up when an answer ends, so
 * many at once would all pass the day's limit.
 */
const openAnswers = processState("pool-open-answers", () => new Map<string, number>());
/** A browser opens a second one while it jumps, and somebody may have two devices. */
const OPEN_ANSWERS_EACH = 6;
const countOpen = (userId: string, change: 1 | -1) => {
  const now = (openAnswers.get(userId) ?? 0) + change;
  if (now > 0) openAnswers.set(userId, now);
  else openAnswers.delete(userId);
};

/** How far each listener is ahead of the pace, for each track: many requests share it. */
const aheadOfPace = processState("pool-pace", () => new Map<string, Ahead>());
/** After this long somebody has all their room back, at any pace. */
const FORGET_PACE_MS = 5 * 60_000;

function slowedTo(pace: Pace, key: string): (pieceBytes: number) => number {
  return (pieceBytes) => {
    const now = performance.now();
    const { ahead, waitMs } = nextPiece(aheadOfPace.get(key), pieceBytes, pace, now);
    // Last in, last out: the first ones are the oldest.
    aheadOfPace.delete(key);
    aheadOfPace.set(key, ahead);
    for (const [other, { at }] of aheadOfPace) {
      if (now - at < FORGET_PACE_MS) break;
      aheadOfPace.delete(other);
    }
    return waitMs;
  };
}

/** The whole file's size: an answer to a range says it after the slash. */
const fileBytesOf = ({ headers }: Response) =>
  Number(headers.get("content-range")?.split("/")[1] ?? headers.get("content-length"));

/**
 * Sound of a pool track for a signed-in listener, whom the caller checked. The
 * entry is looked up for every request and again while an answer runs, so its
 * end counts at once. The answer for everything that may not be heard is the
 * same.
 */
export async function streamPoolAudio(input: {
  entryId: string;
  userId: string;
  range: string | null;
  /** Only the short, in the file that the page was told of. */
  clipVersion?: string | null;
}): Promise<Response> {
  const { entryId, userId, clipVersion = null } = input;
  const entry = await openEntry(entryId);
  if (!entry) return unavailableResponse();
  const isShort = clipVersion !== null;
  const wanted = isShort ? entry.clipKey : (entry.streamKey ?? entry.storageKey);
  // The rest of one part must never come out of another one's file.
  if (wanted === null || (isShort && clipVersion !== entry.clipVersion)) {
    return unavailableResponse();
  }
  if ((openAnswers.get(userId) ?? 0) >= OPEN_ANSWERS_EACH) return tooMany();
  const [served, access] = await Promise.all([
    servedToday(entryId, userId),
    isShort ? null : readFullTrackAccess(userId, entryId),
  ]);
  if (served.isTooMuch) return tooMany();
  // Without a file of its own, the short comes out of the full track: as much
  // of it as a short is, for somebody who may not have more.
  const shortOnly = !isShort && access?.state !== "open";
  const most = shortOnly ? FULL_FROM_BYTES - served.ofTheFullTrack : Infinity;
  if (shortOnly && (entry.clipKey !== null || most <= 0)) return tooMany();
  const { workspaceId } = entry;
  const response = await audioResponse(
    { storageKey: wanted, contentType: AUDIO_CONTENT_TYPES.mp3 },
    input.range,
  );
  if (!response.ok) return response;
  const pace = isShort ? null : paceOf(fileBytesOf(response), entry.durationMs ?? 0);
  countOpen(userId, 1);
  return counted(workspaceId, response, {
    waitFor: pace ? slowedTo(pace, `${userId} ${entryId}`) : undefined,
    onEnd: async (bytes) => {
      countOpen(userId, -1);
      if (bytes > 0) await addPoolBytes({ entryId, workspaceId, userId }, bytes, isShort);
    },
    mayGoOn: async (bytes) => {
      if (bytes >= most) return false;
      const [stillIn, blocked] = await Promise.all([openEntry(entryId), poolBlockReason(userId)]);
      return stillIn !== null && blocked === null;
    },
  });
}

/**
 * Accounts that got many full tracks and played less than half of them: maybe
 * a program that fetches them. For an admin, who decides; nothing happens by
 * itself. An account that is blocked from the pool already is left out.
 */
export async function listHeavyLoaders() {
  const perTrack = db()
    .select({
      userId: poolListen.userId,
      entryId: poolListen.entryId,
      played: sql<boolean>`bool_or(${poolListen.played})`.as("was_played"),
    })
    .from(poolListen)
    .where(gte(poolListen.day, sql`${today} - ${LOADS_KEPT_DAYS}::int`))
    .groupBy(poolListen.userId, poolListen.entryId)
    .having(gte(sum(poolListen.fullBytes), sql`${FULL_FROM_BYTES}::bigint`))
    .as("per_track");
  const played = sql`count(*) filter (where ${perTrack.played})`;
  return db()
    .select({
      userId: perTrack.userId,
      email: user.email,
      tracks: count(),
      played: sql<number>`${played}`.mapWith(Number),
    })
    .from(perTrack)
    .innerJoin(user, eq(user.id, perTrack.userId))
    .where(
      notExists(
        db()
          .select({ userId: poolBlock.userId })
          .from(poolBlock)
          .where(eq(poolBlock.userId, user.id)),
      ),
    )
    .groupBy(perTrack.userId, user.email)
    .having(sql`count(*) >= ${HEAVY_TRACKS}::int and ${played} * 2 < count(*)`)
    .orderBy(desc(count()), user.email)
    .limit(20);
}
