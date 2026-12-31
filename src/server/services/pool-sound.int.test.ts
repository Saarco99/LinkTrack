import { rm } from "node:fs/promises";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  createArtist,
  createListener,
  createRegular,
  createUploaded,
} from "@tests/integration/pool";
import { db } from "@/server/db/client";
import { poolClip, poolEntry, poolListen, trackAudio, user } from "@/server/db/schema";
import {
  FULL_FROM_BYTES,
  FULL_TRACKS_A_DAY,
  HEAVY_TRACKS,
  LOADS_KEPT_DAYS,
} from "@/server/domain/pool-full-track";
import { listenerData } from "./listeners";
import { putInPool } from "./pool";
import { tidyPoolListens } from "./pool-history";
import {
  agreeToPromise,
  listHeavyLoaders,
  readFullTrackAccess,
  streamPoolAudio,
} from "./pool-sound";

beforeEach(() => db().delete(poolEntry));
afterAll(() => rm(process.env.UPLOADS_DIR ?? "", { recursive: true, force: true }));

/** A track without a file for its short, which the worker would make. */
async function inThePool(file?: Buffer, durationMs: number | null = 360_000) {
  const artist = await createArtist();
  const trackId = await createUploaded(artist.workspaceId, "Two Left Shoes", file);
  await db().update(trackAudio).set({ durationMs }).where(eq(trackAudio.trackId, trackId));
  await putInPool({ ...artist, trackId, genres: ["techno"], days: 14 });
  const [entry] = await db().select().from(poolEntry).where(eq(poolEntry.trackId, trackId));
  return { workspaceId: artist.workspaceId, entryId: entry!.id };
}
async function statusOf(entryId: string, userId: string) {
  const response = await streamPoolAudio({ entryId, userId, range: null });
  await response.body?.cancel();
  return response.status;
}
/** Rows as if these entries were sent to somebody. */
async function sent(
  userId: string,
  { workspaceId, entryId }: { workspaceId: string; entryId: string },
  what: Partial<typeof poolListen.$inferInsert> = {},
  daysAgo = 0,
) {
  const day = sql<string>`(now() at time zone 'utc')::date - ${daysAgo}::int`;
  const bytes = { bytesServed: FULL_FROM_BYTES, fullBytes: FULL_FROM_BYTES };
  await db()
    .insert(poolListen)
    .values({ entryId, workspaceId, userId, day, ...bytes, ...what });
}
/** More stays of the same workspace, without sound: only their numbers matter. */
async function moreEntries({ workspaceId }: { workspaceId: string }, howMany: number) {
  const entries = [];
  for (let index = 0; index < howMany; index += 1) {
    const trackId = await createUploaded(workspaceId, `Track ${index}`);
    const [entry] = await db()
      .insert(poolEntry)
      .values({
        workspaceId,
        trackId,
        title: `Track ${index}`,
        genres: ["techno"],
        endsAt: sql`now() + interval '7 days'`,
      })
      .returning({ entryId: poolEntry.id });
    entries.push({ workspaceId, entryId: entry!.entryId });
  }
  return entries;
}

describe("who hears the full track", () => {
  it("is an account of more than a day that gave the promise", async () => {
    const userId = await createListener();
    expect(await readFullTrackAccess(userId)).toMatchObject({ state: "new_account" });
    await db()
      .update(user)
      .set({ createdAt: sql`now() - interval '25 hours'` })
      .where(eq(user.id, userId));
    expect(await readFullTrackAccess(userId)).toEqual({ state: "promise" });
    expect((await listenerData(userId))?.listener?.promisedNotToRecordAt).toBeNull();
    await agreeToPromise(userId);
    expect(await readFullTrackAccess(userId)).toEqual({ state: "open" });
    expect((await listenerData(userId))?.listener?.promisedNotToRecordAt).toBeInstanceOf(Date);
    expect(await readFullTrackAccess((await createArtist()).userId)).toBeNull();
  });

  it("ends after many different ones in a day, and never in the middle of a track", async () => {
    const [first, userId] = [await inThePool(), await createRegular()];
    const others = await moreEntries(first, FULL_TRACKS_A_DAY);
    for (const entry of others.slice(1)) await sent(userId, entry);
    expect(await statusOf(first.entryId, userId)).toBe(200);
    await sent(userId, others[0]!, {}, 1); // Yesterday does not count.
    expect(await readFullTrackAccess(userId)).toEqual({ state: "open" });
    await sent(userId, others[0]!);
    expect(await readFullTrackAccess(userId)).toMatchObject({ state: "used_up" });
    expect(await readFullTrackAccess(userId, first.entryId)).toMatchObject({ state: "used_up" });
    // Its short goes on, and has no file of its own here. More than that does not.
    expect(await statusOf(first.entryId, userId)).toBe(200);
    await sent(userId, first);
    expect(await statusOf(first.entryId, userId)).toBe(429);
    await db().delete(poolListen).where(eq(poolListen.entryId, first.entryId));
    expect(await readFullTrackAccess(userId, others[0]!.entryId)).toEqual({ state: "open" });
  }, 30_000);

  it("gives anybody else about a minute of it, however many answers they open", async () => {
    // Two minutes at 320 kbit/s, without a length: nobody knows its pace.
    const entry = await inThePool(Buffer.alloc(4_800_000, 7), null);
    const userId = await createListener();
    const parts = Array.from({ length: 6 }, (_, index) => `bytes=${index * 800_000}-`);
    const took = await Promise.all(
      parts.map(async (range) => {
        const response = await streamPoolAudio({ entryId: entry.entryId, userId, range });
        // The last ones may come when all of it went out already.
        expect([206, 429]).toContain(response.status);
        let bytes = 0;
        try {
          for await (const piece of response.body ?? []) bytes += piece.byteLength;
        } catch (error) {
          expect(error).toMatchObject({ message: "no longer allowed" });
        }
        return bytes;
      }),
    );
    const all = took.reduce((sum, bytes) => sum + bytes, 0);
    expect(all).toBeGreaterThanOrEqual(2_400_000);
    expect(all).toBeLessThan(2_500_000);
    const [row] = await db().select().from(poolListen);
    expect(row!.fullBytes).toBe(all);
    expect(await statusOf(entry.entryId, userId)).toBe(429);
  }, 20_000);

  it("is asked for when the short has a file that did not play, and gives the same minute", async () => {
    const entry = await inThePool(Buffer.alloc(4_800_000, 7), 120_000);
    const [stored] = await db().select().from(trackAudio);
    await db()
      .insert(poolClip)
      .values({
        ...entry,
        audioId: stored!.id,
        startSeconds: 0,
        storageKey: stored!.storageKey,
      });
    expect(await statusOf(entry.entryId, await createListener())).toBe(200);
  });
});

describe("the open answers of one listener", () => {
  it("are six at most, also when all are asked for at the same moment", async () => {
    const { entryId } = await inThePool();
    const userId = await createRegular();
    const many = await Promise.all(
      Array.from({ length: 20 }, () => streamPoolAudio({ entryId, userId, range: null })),
    );
    expect(many.filter((response) => response.status === 200)).toHaveLength(6);
    expect(many.filter((response) => response.status === 429)).toHaveLength(14);
    await Promise.all(many.map((response) => response.body?.cancel()));
    expect(await statusOf(entryId, userId)).toBe(200);
  });

  it("are given back when nothing is sent, and when somebody left before it began", async () => {
    const { entryId } = await inThePool();
    const userId = await createRegular();
    for (let times = 0; times < 8; times += 1) {
      const nothing = "00000000-0000-4000-8000-000000000000";
      expect(await statusOf(nothing, userId)).toBe(404);
      const answer = await streamPoolAudio({ entryId, userId, range: "bytes=99999999-" });
      expect(answer.status).toBe(416);
      // Nobody reads or cancels these bodies.
      const early = await streamPoolAudio({
        entryId,
        userId,
        range: null,
        signal: AbortSignal.abort(),
      });
      const leaving = new AbortController();
      const late = await streamPoolAudio({ entryId, userId, range: null, signal: leaving.signal });
      leaving.abort();
      expect([early.status, late.status]).toEqual([200, 200]);
    }
    await expect.poll(() => statusOf(entryId, userId)).toBe(200);
  });
});

describe("the pace", () => {
  it("is a minute of sound at once, shared by every answer, and slow after it", async () => {
    // Two minutes of 40 kB/s: 2.4 MB at once, and then 80 kB in a second.
    const { entryId } = await inThePool(Buffer.alloc(4_800_000, 7), 120_000);
    const userId = await createRegular();
    const read = async (range: string, ms: number) => {
      const response = await streamPoolAudio({ entryId, userId, range });
      expect(response.status).toBe(206);
      const reader = response.body!.getReader();
      let bytes = 0;
      const stop = setTimeout(() => void reader.cancel(), ms);
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
      }
      clearTimeout(stop);
      return bytes;
    };
    const first = await read("bytes=0-", 1_500);
    expect(first).toBeGreaterThan(2_300_000);
    expect(first).toBeLessThan(2_800_000);
    // A piece that was dropped while it waited is not charged: the next one comes no later.
    for (let jump = 0; jump < 5; jump += 1) await read(`bytes=${3_200_000 + jump}-`, 20);
    // Asking again for another part gives no second minute at once.
    expect(await read("bytes=3000000-", 1_000)).toBeLessThan(300_000);
    // Somebody else has their own.
    const other = await streamPoolAudio({
      entryId,
      userId: await createRegular(),
      range: "bytes=0-999999",
    });
    expect((await other.arrayBuffer()).byteLength).toBe(1_000_000);
  }, 20_000);
});

describe("accounts that load and do not play", () => {
  it("are shown to an admin, and their loads are kept for that", async () => {
    const entries = await moreEntries(await createArtist(), HEAVY_TRACKS);
    const [loads, listens, few] = [
      await createRegular(),
      await createRegular(),
      await createRegular(),
    ];
    for (const [index, entry] of entries.entries()) {
      await sent(loads, entry, { played: index < HEAVY_TRACKS / 2 - 1 }, 5);
      await sent(listens, entry, { played: index < HEAVY_TRACKS / 2 }, 5);
      if (index > 0) await sent(few, entry, {}, 5);
    }
    await tidyPoolListens();
    expect(await listHeavyLoaders()).toEqual([
      {
        userId: loads,
        email: expect.any(String),
        tracks: HEAVY_TRACKS,
        played: HEAVY_TRACKS / 2 - 1,
      },
    ]);
    // A cleared history keeps its plays, and goes after two days as the page says.
    await db().delete(poolListen);
    for (const entry of entries) await sent(listens, entry, { counted: true }, 1);
    expect(await listHeavyLoaders()).toEqual([]);
    await db()
      .update(poolListen)
      .set({ day: sql`${poolListen.day} - 1` });
    await tidyPoolListens();
    expect(await db().select().from(poolListen)).toEqual([]);
    await sent(loads, entries[0]!, {}, LOADS_KEPT_DAYS);
    await sent(loads, entries[1]!, {}, LOADS_KEPT_DAYS + 1);
    await tidyPoolListens();
    expect(await db().select().from(poolListen)).toHaveLength(1);
  }, 30_000);
});
