import { rm } from "node:fs/promises";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createArtist, createListener, createUploaded } from "@tests/integration/pool";
import { db } from "@/server/db/client";
import { poolEntry, poolListen } from "@/server/db/schema";
import { putInPool, takeOutOfPool } from "./pool";
import { clearHistory, likedTracks, playedTracks } from "./pool-history";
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
    { day: dayAgo(0), bytesServed: 5000, listenedMs: 0, played: false, depth: 0 },
  ]);
  expect(await likedTracks(mara)).toHaveLength(1);
  expect(await playedTracks(jo)).toHaveLength(1);
});
