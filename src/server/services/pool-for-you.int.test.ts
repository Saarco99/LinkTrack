import { rm } from "node:fs/promises";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";
import { createArtist, createListener, createUploaded } from "@tests/integration/pool";
import { signListenSession } from "@/server/crypto/listening";
import { db } from "@/server/db/client";
import {
  listenerProfile,
  poolEntry,
  poolFeedTotals,
  poolListen,
  poolReaction,
  user,
} from "@/server/db/schema";
import type { Genre } from "@/server/domain/genres";
import {
  FEED_MEMORY_DAYS,
  feedTotals,
  stepValue,
  type FeedStep,
  type Fit,
} from "@/server/domain/pool-for-you";
import * as listeners from "./listeners";
import { getListenerProfile, listenerData } from "./listeners";
import { putInPool } from "./pool";
import { feedOrder, hideTrack } from "./pool-feed";
import {
  forgetFeedTotals,
  inOrderForYou,
  readFeedTotals,
  setFeedLearns,
  workOutFeedTotals,
} from "./pool-for-you";
import { clearHistory, tidyPoolListens } from "./pool-history";
import { recordPoolBeacon } from "./pool-results";

let off = false;
beforeEach(async () => {
  vi.spyOn(listeners, "poolIsOff").mockImplementation(() => off);
  await db().delete(poolEntry);
  await db().delete(poolFeedTotals);
  forgetFeedTotals();
});
afterEach(() => vi.restoreAllMocks());
afterAll(() => rm(process.env.UPLOADS_DIR ?? "", { recursive: true, force: true }));

async function inThePool(genres: Genre[] = ["techno"]) {
  const artist = await createArtist();
  const trackId = await createUploaded(artist.workspaceId, "Two Left Shoes");
  await putInPool({ ...artist, trackId, genres, days: 14 });
  const [entry] = await db().select().from(poolEntry).where(eq(poolEntry.trackId, trackId));
  return { ...artist, trackId, entryId: entry!.id };
}
type Entry = Awaited<ReturnType<typeof inThePool>>;

/** A listener whose account is old enough to count. */
async function listenerOf(genres: Genre[] = ["techno"]) {
  const userId = await createListener();
  await db()
    .update(user)
    .set({ createdAt: sql`now() - interval '3 days'` })
    .where(eq(user.id, userId));
  await db().update(listenerProfile).set({ genres }).where(eq(listenerProfile.userId, userId));
  return userId;
}

const DID: Record<Exclude<FeedStep, "pressed">, Partial<typeof poolListen.$inferInsert>> = {
  swiped: { shown: true },
  played: { shown: true, played: true, listenedMs: 9000 },
  heardClip: { shown: true, played: true, listenedMs: 44_000, depth: 25 },
  wentOn: { shown: true, played: true, listenedMs: 60_000, wentOn: true, depth: 50 },
  heardMost: { shown: true, played: true, listenedMs: 200_000, depth: 75 },
};
async function did(step: FeedStep, { entryId, workspaceId }: Entry, userId: string, daysAgo = 1) {
  const day = sql<string>`(now() at time zone 'utc')::date - ${daysAgo}::int`;
  const what = step === "pressed" ? DID.played : DID[step];
  await db()
    .insert(poolListen)
    .values({ entryId, workspaceId, userId, day, bytesServed: 1000, ...what });
  if (step !== "pressed") return;
  const likedAt = sql<Date>`now() - make_interval(days => ${daysAgo})`;
  await db().insert(poolReaction).values({ entryId, workspaceId, userId, likedAt });
}
const forYou = async (userId: string, genres: Genre[] | null = null) =>
  (await feedOrder(userId, { order: "forYou", genres })).entryIds;

it("adds up in the database what the rules say", async () => {
  const entry = await inThePool(["techno", "house"]);
  const people: [FeedStep, Genre[], Fit][] = [
    ["swiped", ["techno"], "main"],
    ["played", ["house"], "partly"],
    ["heardClip", ["trance"], "other"],
    ["wentOn", [], "partly"],
    ["heardMost", ["trance", "house"], "partly"],
    ["pressed", ["house", "techno"], "main"],
  ];
  for (const [step, genres] of people) await did(step, entry, await listenerOf(genres));
  const { usual, tracks } = await readFeedTotals();
  const expected = feedTotals(
    people.map(([step, , fit]) => ({
      entryId: entry.entryId,
      fit,
      listeners: 1,
      values: stepValue(step),
    })),
  );
  const { shown, surplus } = expected.tracks.get(entry.entryId)!;
  expect(tracks.get(entry.entryId)).toEqual({ shown, surplus: expect.closeTo(surplus, 6) });
  expect(shown).toBe(people.length);
  expect(usual.main).toBeCloseTo(expected.usual.main, 6);
  expect(usual.other).toBeCloseTo(expected.usual.other, 6);
});

it("counts nobody who counts for no chart, and nothing from today or long ago", async () => {
  const entry = await inThePool();
  await did("pressed", entry, await createListener()); // Younger than a day.
  await did("heardMost", entry, entry.userId).catch(() => undefined); // No listener side.
  await did("heardMost", entry, await listenerOf(), 0);
  await did("heardMost", entry, await listenerOf(), FEED_MEMORY_DAYS + 1);
  const silent = await listenerOf();
  await did("heardMost", entry, silent);
  await db().update(poolListen).set({ bytesServed: 0 }).where(eq(poolListen.userId, silent));
  expect((await readFeedTotals()).tracks).toEqual(new Map());
  // The furthest day of one person counts, once.
  const mara = await listenerOf();
  await did("swiped", entry, mara, 1);
  await did("heardMost", entry, mara, 2);
  const { usual, tracks } = await readFeedTotals();
  expect(tracks).toEqual(
    new Map([[entry.entryId, { shown: 1, surplus: expect.closeTo(0.8 - usual.main, 6) }]]),
  );
});

it("counts a listen past midnight, whose sound is on the next day", async () => {
  const entry = await inThePool();
  const mara = await listenerOf();
  await did("heardMost", entry, mara, 5);
  await db().update(poolListen).set({ bytesServed: 0 });
  const day = sql<string>`(now() at time zone 'utc')::date - 4`;
  await db()
    .insert(poolListen)
    .values({ ...entry, userId: mara, day, bytesServed: 1000 });
  await tidyPoolListens();
  expect((await readFeedTotals()).tracks.get(entry.entryId)?.shown).toBe(1);
  // The same for somebody who only swiped.
  await db()
    .update(poolListen)
    .set({ played: false, depth: 0, listenedMs: 0 })
    .where(eq(poolListen.shown, true));
  await tidyPoolListens();
  expect((await readFeedTotals()).tracks.get(entry.entryId)?.shown).toBe(1);
});

it("starts with what fits, stays the same all day, and puts what was seen last", async () => {
  const [trance, techno, house] = [
    await inThePool(["trance"]),
    await inThePool(["techno"]),
    await inThePool(["house"]),
  ];
  const mara = await listenerOf(["techno"]);
  const first = await forYou(mara);
  expect(first).toHaveLength(3);
  expect(first[0]).toBe(techno.entryId);
  expect(await forYou(mara)).toEqual(first);
  expect(await forYou(mara, ["house"])).toEqual([house.entryId]);

  // Liked today: it changes nothing about the rest until tomorrow.
  await did("pressed", trance, mara, 0);
  const rest = first.filter((id) => id !== trance.entryId);
  expect(await forYou(mara)).toEqual([...rest, trance.entryId]);
  await hideTrack(mara, house.entryId);
  expect(await forYou(mara)).toEqual([techno.entryId, trance.entryId]);
  // Their own track is not for them.
  await db()
    .insert(listenerProfile)
    .values({ userId: techno.userId, publicName: "Nova", role: "producer", genres: [] });
  expect(await forYou(techno.userId)).not.toContain(techno.entryId);
});

it("learns what somebody stays with, and only while they let it", async () => {
  const listener = await listenerOf(["techno"]);
  for (let count = 0; count < 12; count += 1) {
    await did("pressed", await inThePool(["trance"]), listener, 3);
    await did("swiped", await inThePool(["techno"]), listener, 3);
  }
  const [techno, trance] = [await inThePool(["techno"]), await inThePool(["trance"])];
  expect((await forYou(listener)).slice(0, 2)).toEqual([trance.entryId, techno.entryId]);
  await setFeedLearns(listener, false);
  // Now only the picked genre counts, and tracks that were swiped past are new again.
  const order = await forYou(listener);
  expect(order.indexOf(techno.entryId)).toBeLessThan(order.indexOf(trance.entryId));
  expect((await getListenerProfile(listener))?.feedLearns).toBe(false);
  // What was only swiped past is forgotten; plays are their history.
  const left = await db()
    .select({ played: poolListen.played, shown: poolListen.shown })
    .from(poolListen)
    .where(eq(poolListen.userId, listener));
  expect(left.filter((row) => row.shown)).toEqual([]);
  expect(left.filter((row) => row.played)).toHaveLength(12);
});

it("remembers a track that was swiped past, unless learning is off", async () => {
  const entry = await inThePool();
  const mara = await listenerOf();
  const report = async (userId: string, listenedMs: number) => {
    const opened = new Date(Date.now() - 60_000);
    await recordPoolBeacon({
      userId,
      body: {
        sid: signListenSession(userId, opened),
        visible: true,
        events: [],
        listenedMs,
        track: entry.entryId,
      },
    });
    const [row] = await db()
      .select({
        shown: poolListen.shown,
        played: poolListen.played,
        listenedMs: poolListen.listenedMs,
      })
      .from(poolListen)
      .where(and(eq(poolListen.userId, userId), eq(poolListen.entryId, entry.entryId)));
    return row;
  };
  expect(await report(mara, 400)).toBeUndefined();
  // More than the time since the page was opened.
  expect(await report(mara, 90_000)).toBeUndefined();
  expect(await report(mara, 2500)).toEqual({ shown: true, played: false, listenedMs: 0 });
  expect((await listenerData(mara))?.heard).toMatchObject([
    { wasOnTheScreen: true, countedAsPlay: false },
  ]);
  await clearHistory(mara);
  expect((await listenerData(mara))?.heard).toMatchObject([{ wasOnTheScreen: false }]);

  const jo = await listenerOf();
  await setFeedLearns(jo, false);
  expect(await report(jo, 2500)).toBeUndefined();
});

it("keeps what was swiped past for 30 days, and no longer", async () => {
  const entry = await inThePool();
  const [recent, old, never] = [await listenerOf(), await listenerOf(), await listenerOf()];
  await did("swiped", entry, recent, FEED_MEMORY_DAYS);
  await did("swiped", entry, old, FEED_MEMORY_DAYS + 1);
  await did("swiped", entry, never, 3);
  await db().update(poolListen).set({ shown: false }).where(eq(poolListen.userId, never));
  await tidyPoolListens();
  const left = await db().select({ userId: poolListen.userId }).from(poolListen);
  expect(left).toEqual([{ userId: recent }]);
});

const storedDays = async () =>
  (await db().select({ day: poolFeedTotals.day }).from(poolFeedTotals)).map(({ day }) => day);
const dayBefore = (days: number) =>
  new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);

/** Two tracks for a new listener: what others did with them decides which is first. */
async function lovedAndSwiped() {
  const [loved, swiped] = [await inThePool(), await inThePool()];
  for (let n = 0; n < 12; n += 1) {
    await did("pressed", loved, await listenerOf());
    await did("swiped", swiped, await listenerOf());
  }
  return [loved.entryId, swiped.entryId];
}

it("gives the order of the stored totals, also in a process that has just started", async () => {
  const [loved, swiped] = await lovedAndSwiped();
  expect(await workOutFeedTotals()).toBe(2);
  const mara = await listenerOf();
  expect(await forYou(mara)).toEqual([loved, swiped]);
  // What happens later today changes nothing, and the worker adds up once a day.
  await db().delete(poolListen);
  forgetFeedTotals();
  expect(await workOutFeedTotals()).toBeNull();
  expect(await forYou(mara)).toEqual([loved, swiped]);
});

it("takes the day before until the worker is done, and one row stays", async () => {
  const [loved, swiped] = await lovedAndSwiped();
  await workOutFeedTotals();
  await db()
    .update(poolFeedTotals)
    .set({ day: dayBefore(1) });
  const mara = await listenerOf();
  expect(await forYou(mara)).toEqual([loved, swiped]);
  expect(await workOutFeedTotals()).toBe(2);
  expect(await storedDays()).toEqual([dayBefore(0)]);
});

it("has an order without any totals, and takes them soon after they are there", async () => {
  const [loved, swiped] = await lovedAndSwiped();
  const tracks = await Promise.all(
    [loved, swiped].map(async (entryId) => {
      const [entry] = await db().select().from(poolEntry).where(eq(poolEntry.id, entryId!));
      return {
        entryId: entryId!,
        workspaceId: entry!.workspaceId,
        genres: ["techno" as const],
        msLeft: 1e9,
      };
    }),
  );
  // Listeners for whom chance alone puts the other one first.
  const now = new Date();
  let mara = "";
  while (mara === "") {
    const one = await listenerOf();
    if ((await inOrderForYou(one, tracks, now))[0] === swiped) mara = one;
  }
  await workOutFeedTotals();
  expect(await inOrderForYou(mara, tracks, now)).toEqual([swiped, loved]);
  const soon = new Date(now.getTime() + 61_000);
  expect(await inOrderForYou(mara, tracks, soon)).toEqual([loved, swiped]);
});

it("keeps no totals while the pool is off", async () => {
  await lovedAndSwiped();
  await workOutFeedTotals();
  off = true;
  expect(await workOutFeedTotals()).toBeNull();
  off = false;
  expect(await storedDays()).toEqual([]);
});

it("is ready at once with 300 tracks and 1,000 listeners", async () => {
  const base = await inThePool();
  const mara = await listenerOf();
  await db().execute(sql`insert into track (id, workspace_id, title)
    select gen_random_uuid(), ${base.workspaceId}, 'many ' || n from generate_series(1, 300) n`);
  await db().execute(sql`insert into track_audio
      (workspace_id, track_id, storage_key, original_name, content_type, size_bytes, stream_key, stream_size_bytes)
    select workspace_id, id, id || '.wav', 'a.wav', 'audio/wav', 1, id || '.mp3', 1
    from track where title like 'many %'`);
  await db().execute(sql`insert into pool_entry (workspace_id, track_id, title, genres, ends_at)
    select workspace_id, id, title, array['techno'], now() + interval '9 days'
    from track where title like 'many %'`);
  await db().execute(sql`insert into "user" (name, email, email_verified, created_at)
    select 'many', 'many-' || n || '@example.com', true, now() - interval '9 days'
    from generate_series(1, 1000) n`);
  await db().execute(sql`insert into listener_profile (user_id, public_name, role)
    select id, 'many', 'dj' from "user" where name = 'many'`);
  // Everybody had 60 of them on the screen.
  await db().execute(sql`insert into pool_listen
      (entry_id, workspace_id, user_id, day, bytes_served, shown, played, listened_ms)
    select e.id, e.workspace_id, u.id, (now() at time zone 'utc')::date - 1, 1, true, true, 9000
    from "user" u join pool_entry e
      on e.title like 'many %' and abs(hashtext(e.id::text || u.id::text)) % 5 = 0
    where u.name = 'many'`);
  await db().execute(sql`analyze`);
  expect(await workOutFeedTotals()).toBeGreaterThan(100);
  forgetFeedTotals();
  const begin = performance.now();
  expect((await forYou(mara)).length).toBeGreaterThan(100);
  const first = performance.now() - begin;
  const again = performance.now();
  await forYou(mara);
  expect(performance.now() - again).toBeLessThan(500);
  // Also the first visit after a start: the worker added everybody up.
  expect(first).toBeLessThan(500);
}, 60_000);
