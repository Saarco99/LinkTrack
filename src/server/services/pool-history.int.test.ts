import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createArtist, createListener, createUploaded } from "@tests/integration/pool";
import { db } from "@/server/db/client";
import {
  poolEntry,
  poolKeep,
  poolListen,
  poolNotification,
  poolReaction,
  track as trackTable,
} from "@/server/db/schema";
import { readMineView, type MineView } from "@/server/domain/pool-mine";
import { leavePool, listenerData } from "./listeners";
import { putInPool, takeOutOfPool } from "./pool";
import { feedOrder, feedTracks } from "./pool-feed";
import {
  clearHistory,
  keepTrack,
  myTracks,
  takeBackPresses,
  tidyPoolListens,
} from "./pool-history";
import { makePoolNews } from "./pool-news";
import { poolResults, reactInPool } from "./pool-results";

beforeEach(() => db().delete(poolEntry));
afterAll(() => rm(process.env.UPLOADS_DIR ?? "", { recursive: true, force: true }));

async function inThePool(title: string) {
  const artist = await createArtist();
  const trackId = await createUploaded(artist.workspaceId, title);
  await putInPool({ ...artist, trackId, genres: ["techno"], days: 14 });
  const [entry] = await db().select().from(poolEntry).where(eq(poolEntry.trackId, trackId));
  return { ...artist, trackId, entryId: entry!.id };
}
type Entry = Awaited<ReturnType<typeof inThePool>>;

const dayAgo = (days: number) =>
  new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
const heard = (
  { entryId, workspaceId }: Entry,
  userId: string,
  day: string,
  change: Partial<typeof poolListen.$inferInsert> = {},
) =>
  db()
    .insert(poolListen)
    .values({
      entryId,
      workspaceId,
      userId,
      day,
      bytesServed: 1000,
      listenedMs: 60_000,
      played: true,
      ...change,
    });

const mine = async (userId: string, change: Partial<MineView> = {}) =>
  (await myTracks(userId, { ...readMineView({}), ...change })).tracks;
const likedTracks = (userId: string) => mine(userId, { show: "liked" });
const playedTracks = (userId: string) => mine(userId, { show: "played" });
const press = (userId: string, entry: Entry, reaction: "like" | "wouldPlay" = "like") =>
  reactInPool({ userId, entryId: entry.entryId, reaction, on: true });
/** The track leaves, and comes back for another stay. */
async function again(entry: Entry, title = "Night Drive"): Promise<Entry> {
  await takeOutOfPool(entry.workspaceId, entry.trackId);
  const [row] = await db()
    .insert(poolEntry)
    .values({
      workspaceId: entry.workspaceId,
      trackId: entry.trackId,
      title,
      genres: ["techno"],
      startsAt: sql`now() + interval '1 second'`,
      endsAt: sql`now() + interval '7 days'`,
    })
    .returning({ id: poolEntry.id });
  return { ...entry, entryId: row!.id };
}

describe("a listener's own tracks", () => {
  it("lists likes with the newest first, also after a track has left", async () => {
    const [first, second] = [await inThePool("First"), await inThePool("Second")];
    const [mara, jo] = [await createListener(), await createListener()];
    await press(mara, first, "like");
    await press(mara, second, "wouldPlay");
    await takeOutOfPool(first.workspaceId, first.trackId);

    expect(await likedTracks(mara)).toEqual([
      {
        entryId: second.entryId,
        title: "Second",
        artist: "Nova Lights",
        inPool: true,
        hasArtwork: false,
        bpm: null,
        musicalKey: null,
        keptAt: null,
        likedAt: expect.any(Date),
        playedAt: null,
        like: false,
        wouldPlay: true,
        day: null,
        depth: 0,
        links: [],
      },
      expect.objectContaining({ title: "First", inPool: false, like: true, wouldPlay: false }),
    ]);
    // Somebody else's page is empty.
    expect(await likedTracks(jo)).toEqual([]);
  });

  it("uses today's names while a track is in, the old title after, and none for one an admin took out", async () => {
    const entry = await inThePool("First");
    const mara = await createListener();
    await reactInPool({ userId: mara, entryId: entry.entryId, reaction: "like", on: true });
    const listed = async () => {
      const [found] = await likedTracks(mara);
      return { title: found?.title, artist: found?.artist };
    };
    await db()
      .update(trackTable)
      .set({ title: "Renamed", artistDisplay: "Nova Lights x Lena Hart" })
      .where(eq(trackTable.id, entry.trackId));
    expect(await listed()).toEqual({ title: "Renamed", artist: "Nova Lights x Lena Hart" });
    await db()
      .update(poolEntry)
      .set({ removedAt: new Date(), removedReason: "Not theirs" })
      .where(eq(poolEntry.id, entry.entryId));
    expect(await listed()).toEqual({ title: null, artist: null });
    // Also for somebody who liked it in an earlier stay.
    const [stay] = await db().select().from(poolEntry);
    const [earlier] = await db()
      .insert(poolEntry)
      .values({
        ...stay!,
        id: randomUUID(),
        startsAt: new Date(Date.now() - 40 * 86_400_000),
        endsAt: new Date(Date.now() - 30 * 86_400_000),
        closedAt: new Date(Date.now() - 30 * 86_400_000),
        removedAt: null,
        removedReason: null,
      })
      .returning();
    await db().update(poolReaction).set({ entryId: earlier!.id });
    expect(await listed()).toEqual({ title: null, artist: null });
    await db().update(poolReaction).set({ entryId: entry.entryId });
    await db().update(poolEntry).set({ removedAt: null, removedReason: null });
    await takeOutOfPool(entry.workspaceId, entry.trackId);
    expect(await listed()).toEqual({ title: "First", artist: "Nova Lights" });
  });

  it("lists what was played once, with the last day and the furthest point", async () => {
    const [first, second] = [await inThePool("First"), await inThePool("Second")];
    const [mara, jo] = [await createListener(), await createListener()];
    await heard(first, mara, dayAgo(3), { depth: 75 });
    await heard(first, mara, dayAgo(1), { depth: 25 });
    await heard(second, mara, dayAgo(2));
    await heard(second, mara, dayAgo(0), { played: false, listenedMs: 3_000 });
    expect(await playedTracks(mara)).toMatchObject([
      { title: "First", day: dayAgo(1), depth: 75, inPool: true },
      { title: "Second", day: dayAgo(2), depth: 0 },
    ]);
    expect(await playedTracks(jo)).toEqual([]);
  });
});

describe("one row for each track", () => {
  const facts = { bpm: 124, musicalKey: "A minor", artworkUrl: "https://example.com/cover.jpg" };
  const describeTrack = ({ trackId }: Entry) =>
    db().update(trackTable).set(facts).where(eq(trackTable.id, trackId));

  it("has the cover, the tempo and the key only while the track is in the pool", async () => {
    const entry = await inThePool("Night Drive");
    await describeTrack(entry);
    const mara = await createListener();
    await press(mara, entry);
    const inside = { bpm: 124, musicalKey: "A minor", hasArtwork: true, inPool: true };
    expect(await mine(mara)).toMatchObject([inside]);
    expect(await mine(mara, { q: "8A" })).toHaveLength(1);
    const outside = { bpm: null, musicalKey: null, hasArtwork: false, inPool: false };
    await takeOutOfPool(entry.workspaceId, entry.trackId);
    expect(await mine(mara)).toMatchObject([{ title: "Night Drive", ...outside }]);
    // Nor does a search tell what the page does not.
    expect(await mine(mara, { q: "8A" })).toEqual([]);
    expect(await mine(mara, { q: "124" })).toEqual([]);
  });

  it("brings its stays together, and opens the one that is on now", async () => {
    const first = await inThePool("Night Drive");
    const mara = await createListener();
    await heard(first, mara, dayAgo(3), { depth: 50 });
    await press(mara, first);
    const second = await again(first);
    const row = { entryId: second.entryId, inPool: true, like: true, depth: 50, day: dayAgo(3) };
    expect(await mine(mara)).toMatchObject([row]);
    await press(mara, second, "wouldPlay");
    expect(await mine(mara)).toMatchObject([{ like: true, wouldPlay: true }]);
    await takeBackPresses(mara, second.entryId);
    expect(await db().select().from(poolReaction)).toEqual([]);
    expect(await mine(mara)).toMatchObject([{ like: false, wouldPlay: false, likedAt: null }]);
  });

  it("keeps quiet about a title from a stay they know nothing of", async () => {
    const first = await inThePool("Night Drive");
    const mara = await createListener();
    await press(mara, first);
    const second = await again(first, "ND master v7");
    expect(await mine(mara)).toMatchObject([{ entryId: second.entryId, inPool: true }]);
    await takeOutOfPool(second.workspaceId, second.trackId);
    expect(await mine(mara)).toMatchObject([{ entryId: first.entryId, title: "Night Drive" }]);
  });
});

describe("Keep", () => {
  const order = async (userId: string) =>
    (await feedOrder(userId, { order: "forYou", genres: null })).entryIds;

  it("is for the listener alone: no number, no notice, no other order", async () => {
    const [entry, other] = [await inThePool("Night Drive"), await inThePool("Other")];
    const [mara, jo] = [await createListener(), await createListener()];
    const before = [await order(mara), await poolResults(entry.workspaceId, entry.trackId)];
    expect(await keepTrack(mara, entry.entryId, true)).toBe(true);
    // Pressed twice, it is kept once, from the first moment on.
    const [first] = await db().select().from(poolKeep);
    expect(await keepTrack(mara, entry.entryId, true)).toBe(true);
    expect(await db().select().from(poolKeep)).toEqual([first]);
    expect([await order(mara), await poolResults(entry.workspaceId, entry.trackId)]).toEqual(
      before,
    );
    await db()
      .update(poolEntry)
      .set({ endsAt: sql`now() + interval '5 hours'` });
    await makePoolNews();
    expect(await db().select().from(poolNotification)).toEqual([]);

    expect(await mine(mara, { show: "kept" })).toMatchObject([{ title: "Night Drive" }]);
    expect(await mine(jo)).toEqual([]);
    const shown = await feedTracks(mara, [entry.entryId, other.entryId]);
    expect(shown.map(({ kept }) => kept)).toEqual([true, false]);
    // The artist opens the same track, and nothing says that somebody kept it.
    const [theirs] = await feedTracks(entry.userId, [entry.entryId]);
    expect(theirs).toMatchObject({ kept: false, own: { likes: 0, wouldPlay: 0, listeners: 0 } });
  });

  it("holds for the track in its next stay, and comes off after it has left", async () => {
    const first = await inThePool("Night Drive");
    const mara = await createListener();
    await keepTrack(mara, first.entryId, true);
    const second = await again(first);
    expect(await feedTracks(mara, [second.entryId])).toMatchObject([{ kept: true }]);
    await takeOutOfPool(second.workspaceId, second.trackId);
    expect(await mine(mara, { show: "kept" })).toHaveLength(1);
    expect(await keepTrack(mara, second.entryId, false)).toBe(true);
    expect(await db().select().from(poolKeep)).toEqual([]);
    // Nobody can keep what they cannot hear.
    expect(await keepTrack(mara, second.entryId, true)).toBe(false);
  });

  it("is not there for the own track, or for somebody without a listener side", async () => {
    const entry = await inThePool("Night Drive");
    expect(await keepTrack(entry.userId, entry.entryId, true)).toBe(false);
    expect(await db().select().from(poolKeep)).toEqual([]);
  });

  it("is in the data, outlasts the history, and goes with the listener side", async () => {
    const entry = await inThePool("Night Drive");
    const mara = await createListener();
    await keepTrack(mara, entry.entryId, true);
    await heard(entry, mara, dayAgo(1));
    expect((await listenerData(mara))?.kept).toEqual([
      { track: "Night Drive", keptAt: expect.any(Date) },
    ]);
    await clearHistory(mara);
    expect(await mine(mara)).toMatchObject([{ keptAt: expect.any(Date), day: null, depth: 0 }]);
    await leavePool({ userId: mara, signedInAt: new Date() });
    expect(await db().select().from(poolKeep)).toEqual([]);
  });
});

it("stays quick with many tracks, and never loses a kept one behind them", async () => {
  const entry = await inThePool("Kept long ago");
  const mara = await createListener();
  await keepTrack(mara, entry.entryId, true);
  await db().execute(sql`update pool_keep set kept_at = now() - interval '300 days'`);
  await db().execute(sql`with made as (
      insert into track (workspace_id, title)
      select ${entry.workspaceId}, 'Played ' || n from generate_series(1, 1200) as n
      returning id, workspace_id, title
    ), stays as (
      insert into pool_entry (workspace_id, track_id, title, genres, ends_at)
      select workspace_id, id, title, '{techno}', now() + interval '1 day' from made
      returning id, workspace_id
    )
    insert into pool_listen (entry_id, workspace_id, user_id, day, played)
    select id, workspace_id, ${mara}, current_date - 1, true from stays`);
  const began = performance.now();
  const page = await myTracks(mara, { ...readMineView({}), sort: "title", page: 2 });
  expect(performance.now() - began).toBeLessThan(2000);
  expect(page).toMatchObject({ isCut: true, inList: 1000, window: { from: 51, to: 100 } });
  expect(page.tracks).toHaveLength(50);
  expect(await mine(mara, { show: "kept" })).toMatchObject([{ title: "Kept long ago" }]);
});

it("clears the history, and keeps the artist's numbers, the likes and today's traffic", async () => {
  const track = await inThePool("Night Drive");
  const [mara, jo] = [await createListener(), await createListener()];
  for (const userId of [mara, jo]) {
    await heard(track, userId, dayAgo(1), { depth: 100 });
    await heard(track, userId, dayAgo(0), { bytesServed: 5000 });
    await reactInPool({ userId, entryId: track.entryId, reaction: "like", on: true });
  }
  const before = await poolResults(track.workspaceId, track.trackId);
  expect(before).toEqual({
    listeners: 2,
    plays: 4,
    heardMost: 2,
    wentOn: 0,
    likes: 2,
    wouldPlay: 0,
  });

  // Twice at once: the totals are added one time.
  await Promise.all([clearHistory(mara), clearHistory(mara)]);
  expect(await playedTracks(mara)).toEqual([]);
  expect(await poolResults(track.workspaceId, track.trackId)).toEqual(before);
  expect(await db().select().from(poolListen).where(eq(poolListen.userId, mara))).toMatchObject([
    { day: dayAgo(0), bytesServed: 5000, listenedMs: 0, played: false, depth: 0, counted: true },
  ]);
  // Played again on the same day: in their list, and no second play for the artist.
  await db().update(poolListen).set({ played: true }).where(eq(poolListen.userId, mara));
  expect(await playedTracks(mara)).toHaveLength(1);
  expect(await poolResults(track.workspaceId, track.trackId)).toEqual(before);
  await clearHistory(mara);
  expect(await poolResults(track.workspaceId, track.trackId)).toEqual(before);
  expect(await likedTracks(mara)).toHaveLength(1);
  expect(await playedTracks(jo)).toHaveLength(1);
});

it("deletes old days without a play, and keeps those of a track somebody played", async () => {
  const [first, second] = [await inThePool("First"), await inThePool("Second")];
  const mara = await createListener();
  const loaded = { played: false, listenedMs: 0 };
  const third = await inThePool("Third");
  // Cleared, and played again later: the cleared day still goes.
  await heard(third, mara, dayAgo(2), { ...loaded, counted: true });
  await heard(third, mara, dayAgo(0));
  // Too old for the Top 10 as well.
  await heard(second, mara, dayAgo(9), loaded);
  await heard(first, mara, dayAgo(3), loaded);
  await heard(first, mara, dayAgo(1), loaded);
  await heard(second, mara, dayAgo(4));
  await heard(second, mara, dayAgo(3), loaded);
  await tidyPoolListens();
  const left = await db().select().from(poolListen).orderBy(poolListen.day);
  expect(left.map(({ entryId, day }) => [entryId, day])).toEqual([
    [second.entryId, dayAgo(4)],
    [second.entryId, dayAgo(3)],
    [first.entryId, dayAgo(1)],
    [third.entryId, dayAgo(0)],
  ]);
});
