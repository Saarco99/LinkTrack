import "server-only";
import { and, count, desc, eq, gte, ne, notExists, sql, sum } from "drizzle-orm";
import { logger } from "@/lib/logger";
import { processState } from "@/lib/process-state";
import { findMp3Part, type FileSpan } from "@/server/audio/mp3-part";
import { db } from "@/server/db/client";
import { listenerProfile, poolBlock, poolCopy, poolListen, user } from "@/server/db/schema";
import { AUDIO_CONTENT_TYPES } from "@/server/domain/audio";
import { ENTRY_BYTES_A_DAY, LISTENER_BYTES_A_DAY } from "@/server/domain/pool";
import { clipWindow, cutVersion } from "@/server/domain/pool-clip";
import {
  FULL_FROM_BYTES,
  fullTrackAccess,
  HEAVY_TRACKS,
  LOADS_KEPT_DAYS,
  PROMISE_VERSION,
  uploadVersion,
  type FullTrackAccess,
} from "@/server/domain/pool-full-track";
import { uploadPath } from "@/server/storage/uploads";
import { counted, unavailableResponse } from "./listening-media";
import { poolBlockReason } from "./listeners";
import { openEntry, today, tooMany } from "./pool";
import { isMissing } from "./pool-files";
import { audioResponse, filePartResponse } from "./track-audio";

const log = logger.child({ component: "pool-sound" });

/*
 * The sound of the track pool: which part somebody gets, and how much in a
 * day. The rules are in domain/pool-full-track.ts.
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

/** Where the shorts that were cut lately lie in their files, which never change. */
const cutPlaces = processState(
  "pool-cut-places",
  () => new Map<string, Promise<FileSpan | null>>(),
);
const CUT_PLACES_KEPT = 500;

/**
 * The short out of the MP3 copy: the worker has not made its file, or could
 * not, or it is gone. Always out of the copy that listening pages have too: the
 * pool's own may come while somebody hears this one. Null when it cannot be read.
 */
async function cutShort(entry: OpenEntry, range: string | null): Promise<Response | null> {
  const storageKey = entry.streamKey ?? entry.storageKey;
  const file = uploadPath(storageKey);
  const part = clipWindow(entry.clipStart, entry.durationMs);
  const key = `${storageKey} ${part.startSeconds} ${part.seconds}`;
  let place = cutPlaces.get(key);
  if (!place) {
    place = findMp3Part(file, part).catch(() => null);
    cutPlaces.set(key, place);
    for (const [oldest] of cutPlaces) {
      if (cutPlaces.size <= CUT_PLACES_KEPT) break;
      cutPlaces.delete(oldest);
    }
  }
  const found = await place;
  if (found) return filePartResponse(file, found, AUDIO_CONTENT_TYPES.mp3, range);
  // Looked for again the next time.
  cutPlaces.delete(key);
  log.warn("could not read the sound of a short");
  return null;
}

type OpenEntry = NonNullable<Awaited<ReturnType<typeof openEntry>>>;
type Send = (range: string | null) => Promise<Response | null>;

/** The file with this version, or null when there is none: another one took its place. */
function soundOf(entry: OpenEntry, isShort: boolean, version: string): Send | null {
  const file = (storageKey: string): Send => {
    return (range) => audioResponse({ storageKey, contentType: AUDIO_CONTENT_TYPES.mp3 }, range);
  };
  const { audioId, clipKey, copyKey } = entry;
  if (isShort) {
    const { startSeconds } = clipWindow(entry.clipStart, entry.durationMs);
    if (version === cutVersion(startSeconds, audioId)) return (range) => cutShort(entry, range);
    return clipKey !== null && version === entry.clipVersion ? file(clipKey) : null;
  }
  if (version === uploadVersion(audioId)) {
    return entry.oldFileKept ? file(entry.streamKey ?? entry.storageKey) : null;
  }
  if (copyKey === null || version !== entry.copyVersion) return null;
  return async (range) => {
    const response = await file(copyKey)(range);
    if (response?.status === 404 && (await isMissing(uploadPath(copyKey)))) {
      // The page asks for the track again and gets the file from before, and
      // the worker makes another copy.
      await db().delete(poolCopy).where(eq(poolCopy.version, version));
      log.warn("a copy of a full track is gone");
    }
    return response;
  };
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
  /** The whole track, or only its short. */
  part: "full" | "short";
  /** Which file of it, as the page was told. */
  version: string;
  range: string | null;
  /** The visitor's request, which ends when they leave. */
  signal?: AbortSignal;
}): Promise<Response> {
  const { entryId, userId, version, range } = input;
  const isShort = input.part === "short";
  // Before anything is waited for, or many requests at once would all find a place.
  const leave = takePlace(userId);
  if (!leave) return tooMany();
  let isRunning = false;
  try {
    const entry = await openEntry(entryId);
    if (!entry) return unavailableResponse();
    const { workspaceId } = entry;
    // The rest of one file must never come out of another one.
    const send = soundOf(entry, isShort, version);
    if (!send) return unavailableResponse();
    const [isTooMuch, access] = await Promise.all([
      isTooMuchToday(entryId, userId),
      isShort ? null : readFullTrackAccess(userId, entryId),
    ]);
    if (isTooMuch || (!isShort && access?.state !== "open")) return tooMany();
    const response = await send(range);
    if (!response) return unavailableResponse();
    if (!response.ok || !response.body) return response;
    isRunning = true;
    return counted(workspaceId, response, {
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
