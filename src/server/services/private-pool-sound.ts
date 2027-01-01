import "server-only";
import { and, eq, lt, not, sql, sum } from "drizzle-orm";
import { processState } from "@/lib/process-state";
import { createRateLimiter } from "@/lib/rate-limit";
import { verifyListenSession } from "@/server/crypto/listening";
import { db } from "@/server/db/client";
import { listenerProfile, privatePoolListen } from "@/server/db/schema";
import { AUDIO_CONTENT_TYPES } from "@/server/domain/audio";
import { beaconSchema, listeningWallClockMs } from "@/server/domain/listening/beacon";
import { addToDay, NOTHING_HEARD, type HeardOnDay } from "@/server/domain/listening/day";
import { countsAsPlay } from "@/server/domain/listening/play";
import { uploadVersion } from "@/server/domain/pool-full-track";
import {
  PRIVATE_LISTENER_BYTES_A_DAY,
  PRIVATE_TRACK_BYTES_A_DAY,
} from "@/server/domain/private-pool";
import { findPrivateTrack, type PrivateTrack } from "@/server/repositories/private-pool-access";
import { counted, serveArtwork, unavailableResponse } from "./listening-media";
import { openAnswers } from "./open-answers";
import { today, tooMany } from "./pool";
import { audioResponse } from "./track-audio";

/*
 * The sound and the picture of a track in a private pool, and what its page
 * reports (ADR-0012). Each request asks the rule in
 * repositories/private-pool-access.ts again, and sound that runs asks it every
 * few seconds. The answer for everything that may not be heard is the same.
 */

/** Where a track is in a pool, and who asks for it. */
interface Asked {
  userId: string;
  poolId: string;
  placeId: string;
}

/** The track, when this person may hear it now and it is in the pool of the address. */
async function heardAt({ userId, poolId, placeId }: Asked): Promise<PrivateTrack | null> {
  const found = await findPrivateTrack(userId, placeId);
  return found?.poolId === poolId ? found : null;
}

/** Too much went out to this person today, of this track or of all of them. */
async function isTooMuchToday(userId: string, trackId: string): Promise<boolean> {
  const bytes = sum(privatePoolListen.bytesServed);
  const ofThisTrack = eq(privatePoolListen.trackId, trackId);
  const [row] = await db()
    .select({
      all: sql<number>`coalesce(${bytes}, 0)`.mapWith(Number),
      ofTrack: sql<number>`coalesce(${bytes} filter (where ${ofThisTrack}), 0)`.mapWith(Number),
    })
    .from(privatePoolListen)
    .where(and(eq(privatePoolListen.userId, userId), eq(privatePoolListen.day, today)));
  return (
    row !== undefined &&
    (row.all >= PRIVATE_LISTENER_BYTES_A_DAY || row.ofTrack >= PRIVATE_TRACK_BYTES_A_DAY)
  );
}

async function addBytes(
  row: { workspaceId: string; trackId: string; userId: string },
  bytesServed: number,
): Promise<void> {
  await db()
    .insert(privatePoolListen)
    .values({ ...row, day: today, bytesServed })
    .onConflictDoUpdate({
      target: [privatePoolListen.trackId, privatePoolListen.userId, privatePoolListen.day],
      set: { bytesServed: sql`${privatePoolListen.bytesServed} + excluded.bytes_served` },
    });
}

/** A browser opens a second one while it jumps, and somebody may have two devices. */
const takePlace = openAnswers("private-pool-open-answers", 6);

/**
 * One piece of a track for a signed-in person, whom the caller checked: the
 * file that listening pages send, never the upload of another kind. It is
 * counted for the limits of a day, also when they are taken out meanwhile. The
 * artist's own listening has no limit and is stored nowhere.
 */
export async function streamPrivateTrack(
  input: Asked & {
    /** Which file of it, as the page was told: the rest of one never comes out of another one. */
    version: string;
    range: string | null;
    /** The visitor's request, which ends when they leave. */
    signal?: AbortSignal;
  },
): Promise<Response> {
  const { userId, version, range, signal } = input;
  // Before anything is waited for, or many requests at once would all find a place.
  const leave = takePlace(userId);
  if (!leave) return tooMany();
  let isRunning = false;
  try {
    const found = await heardAt(input);
    if (!found || version !== uploadVersion(found.audioId)) return unavailableResponse();
    const { workspaceId, trackId, isYours, fileKey: storageKey } = found;
    if (!isYours && (await isTooMuchToday(userId, trackId))) return tooMany();
    const sound = { storageKey, contentType: AUDIO_CONTENT_TYPES.mp3 };
    const response = await audioResponse(sound, range);
    if (!response.ok || !response.body) return response;
    isRunning = true;
    return counted(workspaceId, response, {
      signal,
      onEnd: async (bytes) => {
        try {
          if (bytes > 0 && !isYours) await addBytes({ workspaceId, trackId, userId }, bytes);
        } finally {
          leave();
        }
      },
      // Another file took its place: nobody hears the rest of the one before.
      mayGoOn: async () => (await heardAt(input))?.audioId === found.audioId,
    });
  } finally {
    if (!isRunning) leave();
  }
}

/** Each one fetches a picture from another host. A full pool has 200, and a few visits in a minute are fine. */
const artworkLimiter = processState("private-pool-artwork-limit", () =>
  createRateLimiter({ limit: 600, windowMs: 60_000 }),
);

/** The artwork of a track, from this origin. */
export async function streamPrivateArtwork(asked: Asked): Promise<Response> {
  if (!artworkLimiter.hit(asked.userId).allowed) return tooMany();
  const response = await serveArtwork((await heardAt(asked))?.artworkUrl ?? null);
  // The address is no secret: the next person at the same computer could ask for it.
  if (response.ok) response.headers.set("Cache-Control", "private, no-store");
  return response;
}

/**
 * Listening that the page of a pool reports, with the id of the track's place
 * in `track`. The same rules as in the track pool (recordPoolBeacon): one row
 * for a person, a track and a day (UTC), however many pools it is in, and the
 * longest visit of the day counts. Silent about what it refuses, and nothing is
 * stored about an artist's own track.
 */
export async function recordPrivateBeacon(input: {
  userId: string;
  body: unknown;
  now?: Date;
}): Promise<void> {
  const { userId, now = new Date() } = input;
  const beacon = beaconSchema.safeParse(input.body);
  if (!beacon.success || beacon.data.track === undefined) return;
  const { sid, track: placeId, ...report } = beacon.data;
  const visit = verifyListenSession(sid, userId, now);
  if (!visit) return;
  const day = visit.issuedAt.toISOString().slice(0, 10);
  // A shorter visit than one before is still the last time they listened.
  const listened =
    countsAsPlay(report.listenedMs) &&
    report.listenedMs <= listeningWallClockMs(visit.issuedAt, now);
  await db().transaction(async (tx) => {
    // Held, so that leaving LinkTrack as a listener waits and nothing is saved after it.
    const [listener] = await tx
      .select({ userId: listenerProfile.userId })
      .from(listenerProfile)
      .where(eq(listenerProfile.userId, userId))
      .for("key share");
    const found = listener ? await findPrivateTrack(userId, placeId, tx) : null;
    if (!found || found.isYours) return;
    const { workspaceId, trackId, durationMs: trackDurationMs } = found;
    /** What this report makes of a day, or null when that changes nothing. */
    const added = (row: HeardOnDay) => {
      const { isNew, ...heard } = addToDay(row, report, {
        issuedAt: visit.issuedAt,
        now,
        trackDurationMs,
      });
      return isNew || (heard.played && listened) ? { ...heard, heardAt: now } : null;
    };
    const thatDay = and(
      eq(privatePoolListen.trackId, trackId),
      eq(privatePoolListen.userId, userId),
      eq(privatePoolListen.day, day),
    );
    const lockRow = async () =>
      (await tx.select().from(privatePoolListen).where(thatDay).for("update")).at(0);
    let row = await lockRow();
    if (!row) {
      if (!added(NOTHING_HEARD)) return;
      await tx
        .insert(privatePoolListen)
        .values({ workspaceId, trackId, userId, day })
        .onConflictDoNothing();
      row = await lockRow();
    }
    const change = row && added(row);
    if (change) await tx.update(privatePoolListen).set(change).where(thatDay);
  });
}

/**
 * Forgets how much sound somebody was sent of a track they did not play. The
 * limits need that for its day, and an artist never reads it. Also while
 * private pools are off.
 */
export async function tidyPrivateListens(): Promise<void> {
  await db()
    .delete(privatePoolListen)
    .where(and(not(privatePoolListen.played), lt(privatePoolListen.day, sql`${today} - 1`)));
}
