import "server-only";
import { and, count, desc, eq, gte, ne, notExists, sql, sum } from "drizzle-orm";
import { logger } from "@/lib/logger";
import { processState } from "@/lib/process-state";
import { cutMp3 } from "@/server/audio/mp3-part";
import { db } from "@/server/db/client";
import { listenerProfile, poolBlock, poolListen, user } from "@/server/db/schema";
import { AUDIO_CONTENT_TYPES } from "@/server/domain/audio";
import { ENTRY_BYTES_A_DAY, LISTENER_BYTES_A_DAY } from "@/server/domain/pool";
import { clipWindow, cutVersion } from "@/server/domain/pool-clip";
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
import { uploadPath } from "@/server/storage/uploads";
import { counted, unavailableResponse, type Pacer } from "./listening-media";
import { poolBlockReason } from "./listeners";
import { openEntry, today, tooMany } from "./pool";
import { audioResponse, bytesResponse } from "./track-audio";

const log = logger.child({ component: "pool-sound" });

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

/** The whole file's size: an answer to a range says it after the slash. */
const fileBytesOf = ({ headers }: Response) =>
  Number(headers.get("content-range")?.split("/")[1] ?? headers.get("content-length"));

/** The worker has not made the file of this short, or could not, or it is gone. */
async function cutShort(entry: NonNullable<Awaited<ReturnType<typeof openEntry>>>) {
  const { clipStart, durationMs } = entry;
  const file = uploadPath(entry.streamKey ?? entry.storageKey);
  try {
    return await cutMp3(file, clipWindow(clipStart, durationMs), durationMs);
  } catch {
    log.warn("could not read the sound of a short");
    return null;
  }
}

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
  /** Only the short, as the page was told of it. */
  clipVersion?: string | null;
  /** The visitor's request, which ends when they leave. */
  signal?: AbortSignal;
}): Promise<Response> {
  const { entryId, userId, clipVersion = null, range } = input;
  // Before anything is waited for, or many requests at once would all find a place.
  const leave = takePlace(userId);
  if (!leave) return tooMany();
  let isRunning = false;
  try {
    const entry = await openEntry(entryId);
    if (!entry) return unavailableResponse();
    const { workspaceId, durationMs } = entry;
    const isShort = clipVersion !== null;
    const { startSeconds } = clipWindow(entry.clipStart, durationMs);
    const isCut = clipVersion === cutVersion(startSeconds);
    // The rest of one part must never come out of another one's file.
    if (isShort && !isCut && (clipVersion !== entry.clipVersion || entry.clipKey === null)) {
      return unavailableResponse();
    }
    const [isTooMuch, access] = await Promise.all([
      isTooMuchToday(entryId, userId),
      isShort ? null : readFullTrackAccess(userId, entryId),
    ]);
    if (isTooMuch || (!isShort && access?.state !== "open")) return tooMany();
    const contentType = AUDIO_CONTENT_TYPES.mp3;
    let response: Response;
    if (isCut) {
      const cut = await cutShort(entry);
      if (!cut) return unavailableResponse();
      response = bytesResponse(cut, contentType, range);
    } else {
      const storageKey = (isShort ? entry.clipKey : entry.streamKey) ?? entry.storageKey;
      response = await audioResponse({ storageKey, contentType }, range);
    }
    if (!response.ok || !response.body) return response;
    const pacer = isShort
      ? undefined
      : slowedTo(paceOf(fileBytesOf(response), durationMs), `${userId} ${entryId}`);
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
