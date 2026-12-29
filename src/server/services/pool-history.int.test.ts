import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createArtist, createListener, createUploaded } from "@tests/integration/pool";
import { db } from "@/server/db/client";
import { poolEntry, poolListen, poolReaction, track as trackTable } from "@/server/db/schema";
import { putInPool, takeOutOfPool } from "./pool";
import { clearHistory, likedTracks, playedTracks, tidyPoolListens } from "./pool-history";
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

describe("a listener's own tracks", () => {
  it("lists likes with the newest first, also after a track has left", async () => {
    const [first, second] = [await inThePool("First"), await inThePool("Second")];
    const [mara, jo] = [await createListener(), await createListener()];
    const press = (userId: string, entry: Entry, reaction: "like" | "wouldPlay" | "contact") =>
      reactInPool({ userId, entryId: entry.entryId, reaction, on: true });
    await press(mara, first, "like");
    await press(mara, second, "wouldPlay");
    await press(jo, first, "contact");
    await takeOutOfPool(first.workspaceId, first.trackId);

    expect(await likedTracks(mara)).toEqual([
      {
        entryId: second.entryId,
        title: "Second",
        artist: "Nova Lights",
        inPool: true,
        like: false,
        wouldPlay: true,
      },
      expect.objectContaining({ title: "First", inPool: false, like: true, wouldPlay: false }),
    ]);
    // Somebody else's page is empty, and contact alone is no like.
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

it("clears the history, and keeps the artist's numbers, the likes and today's traffic", async () => {
  const track = await inThePool("Night Drive");
  const [mara, jo] = [await createListener(), await createListener()];
  for (const userId of [mara, jo]) {
    await heard(track, userId, dayAgo(1), { depth: 100 });
    await heard(track, userId, dayAgo(0), { bytesServed: 5000 });
    await reactInPool({ userId, entryId: track.entryId, reaction: "like", on: true });
  }
  const before = await poolResults(track.workspaceId, track.trackId);
  expect(before).toEqual({ listeners: 2, plays: 4, heardMost: 2, likes: 2, wouldPlay: 0 });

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
