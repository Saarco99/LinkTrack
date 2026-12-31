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
  shortBudget,
  type Ahead,
  type FullTrackAccess,
  type Pace,
} from "@/server/domain/pool-full-track";
import { counted, unavailableResponse, type Pacer } from "./listening-media";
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

/** Too much went out today, of this stay to everybody or to this listener. */
async function isTooMuchToday(entryId: string, userId: string): Promise<boolean> {
  const bytes = sum(poolListen.bytesServed).mapWith(Number);
  const [[entry], [listener]] = await Promise.all([
    db()
      .select({ bytes })
      .from(poolListen)
      .where(and(eq(poolListen.entryId, entryId), eq(poolListen.day, today))),
    db()
      .select({ bytes })
      .from(poolListen)
      .where(and(eq(poolListen.userId, userId), eq(poolListen.day, today))),
  ]);
  return (listener?.bytes ?? 0) >= LISTENER_BYTES_A_DAY || (entry?.bytes ?? 0) >= ENTRY_BYTES_A_DAY;
}

/** What this listener got today of the full file of one stay. */
async function fullBytesToday(entryId: string, userId: string): Promise<number> {
  const [row] = await db()
    .select({ bytes: poolListen.fullBytes })
    .from(poolListen)
    .where(
      and(
        eq(poolListen.entryId, entryId),
        eq(poolListen.userId, userId),
        eq(poolListen.day, today),
      ),
    );
  return row?.bytes ?? 0;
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

/** Takes a place for one more answer, and gives back what frees it; null when all are taken. */
function takePlace(userId: string): (() => void) | null {
  const open = openAnswers.get(userId) ?? 0;
  if (open >= OPEN_ANSWERS_EACH) return null;
  openAnswers.set(userId, open + 1);
  return () => {
    const left = (openAnswers.get(userId) ?? 1) - 1;
    if (left > 0) openAnswers.set(userId, left);
    else openAnswers.delete(userId);
  };
}

/** The open answers of one short that comes out of the full file. */
interface OpenShort {
  answers: number;
  /** What the database had when the first of them began. */
  before: Promise<number>;
  /** What all of them sent since. It counts here until the last one has ended. */
  bytes: number;
}
const openShorts = processState("pool-open-shorts", () => new Map<string, OpenShort>());

/** Joins them first and reads after it, so that no answer that just ended is missed. */
function joinShort(entryId: string, userId: string) {
  const key = `${userId} ${entryId}`;
  const together = openShorts.get(key) ?? {
    answers: 0,
    before: fullBytesToday(entryId, userId),
    bytes: 0,
  };
  together.answers += 1;
  openShorts.set(key, together);
  return {
    together,
    leave: () => {
      together.answers -= 1;
      if (together.answers === 0) openShorts.delete(key);
    },
  };
}

/** How far each listener is ahead of the pace, for each track: many requests share it. */
const aheadOfPace = processState("pool-pace", () => new Map<string, Ahead>());
/** After this long somebody has all their room back, at any pace. */
const FORGET_PACE_MS = 5 * 60_000;

function slowedTo(pace: Pace, key: string): Pacer {
  return {
    take(pieceBytes) {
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
    },
    giveBack(pieceBytes) {
      const ahead = aheadOfPace.get(key);
      if (ahead) ahead.bytes = Math.max(0, ahead.bytes - pieceBytes);
    },
  };
}

/** The same, until so much went out with all the answers that share `together`. */
function upTo(most: number, together: { bytes: number }, pacer: Pacer): Pacer {
  return {
    take(pieceBytes) {
      if (together.bytes >= most) return null;
      together.bytes += pieceBytes;
      return pacer.take(pieceBytes);
    },
    giveBack(pieceBytes) {
      together.bytes -= pieceBytes;
      pacer.giveBack(pieceBytes);
    },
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
  /** The visitor's request, which ends when they leave. */
  signal?: AbortSignal;
}): Promise<Response> {
  const { entryId, userId, clipVersion = null } = input;
  // Before anything is waited for, or many requests at once would all find a place.
  const freePlace = takePlace(userId);
  if (!freePlace) return tooMany();
  let leave = freePlace;
  let isRunning = false;
  try {
    const entry = await openEntry(entryId);
    if (!entry) return unavailableResponse();
    const isShort = clipVersion !== null;
    const wanted = isShort ? entry.clipKey : (entry.streamKey ?? entry.storageKey);
    // The rest of one part must never come out of another one's file.
    if (wanted === null || (isShort && clipVersion !== entry.clipVersion)) {
      return unavailableResponse();
    }
    const [isTooMuch, access] = await Promise.all([
      isTooMuchToday(entryId, userId),
      isShort ? null : readFullTrackAccess(userId, entryId),
    ]);
    if (isTooMuch) return tooMany();
    const { workspaceId } = entry;
    const response = await audioResponse(
      { storageKey: wanted, contentType: AUDIO_CONTENT_TYPES.mp3 },
      input.range,
    );
    if (!response.ok || !response.body) return response;
    let pacer: Pacer | undefined;
    if (!isShort) {
      const pace = paceOf(fileBytesOf(response), entry.durationMs);
      pacer = slowedTo(pace, `${userId} ${entryId}`);
      if (access?.state !== "open") {
        // The page asks for this when the short's own file does not play: it is
        // not made yet, the artist moved it, or the connection was lost.
        const { together, leave: leaveShort } = joinShort(entryId, userId);
        leave = () => {
          freePlace();
          leaveShort();
        };
        const most = shortBudget(pace) - (await together.before);
        if (together.bytes >= most) {
          await response.body.cancel();
          return tooMany();
        }
        pacer = upTo(most, together, pacer);
      }
    }
    isRunning = true;
    return counted(workspaceId, response, {
      pace: pacer,
      signal: input.signal,
      onEnd: async (bytes) => {
        try {
          if (bytes > 0) await addPoolBytes({ entryId, workspaceId, userId }, bytes, isShort);
        } finally {
          leave();
        }
      },
      mayGoOn: async () => {
        const [stillIn, blocked] = await Promise.all([openEntry(entryId), poolBlockReason(userId)]);
        return stillIn !== null && blocked === null;
      },
    });
  } finally {
    if (!isRunning) leave();
  }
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
      // A history that was cleared leaves only that the play was counted.
      played: sql<boolean>`bool_or(${poolListen.played} or ${poolListen.counted})`.as("was_played"),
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
