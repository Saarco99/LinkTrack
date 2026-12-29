import { rm } from "node:fs/promises";
import { eq, inArray, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createArtist, createListener, createUploaded } from "@tests/integration/pool";
import { createChannelAccount } from "@tests/integration/fixtures";
import { db } from "@/server/db/client";
import { channelAccount, poolChart, poolEntry, poolListen, user } from "@/server/db/schema";
import type { Genre } from "@/server/domain/genres";
import { saveListenerProfile } from "./listeners";
import * as listeners from "./listeners";
import { listPool, putInPool, takeOutOfPool } from "./pool";
import { poolPlaces, workOutPoolChart } from "./pool-chart";
import { blockFromPool } from "./pool-reports";
import { reactInPool } from "./pool-results";

let off = false;
beforeEach(async () => {
  vi.spyOn(listeners, "poolIsOff").mockImplementation(() => off);
  await db().delete(poolEntry);
});
afterEach(() => vi.restoreAllMocks());
afterAll(() => rm(process.env.UPLOADS_DIR ?? "", { recursive: true, force: true }));

async function inThePool(genres: Genre[] = ["techno"], title = "Night Drive", email?: string) {
  const artist = await createArtist(email);
  const trackId = await createUploaded(artist.workspaceId, title);
  await putInPool({ ...artist, trackId, genres, days: 14 });
  const [entry] = await db().select().from(poolEntry).where(eq(poolEntry.trackId, trackId));
  return { ...artist, trackId, entryId: entry!.id };
}
type Entry = Awaited<ReturnType<typeof inThePool>>;

/** Listeners whose accounts are old enough to count. */
async function grownUp(count: number): Promise<string[]> {
  const ids = await Promise.all(Array.from({ length: count }, createListener));
  await age(ids);
  return ids;
}
const age = (ids: string[]) =>
  db()
    .update(user)
    .set({ createdAt: sql`now() - interval '3 days'` })
    .where(inArray(user.id, ids));

const heard = (
  { entryId, workspaceId }: Entry,
  userId: string,
  { daysAgo = 0, ...change }: Partial<typeof poolListen.$inferInsert> & { daysAgo?: number } = {},
) =>
  db()
    .insert(poolListen)
    .values({
      entryId,
      workspaceId,
      userId,
      day: new Date(Date.now() - daysAgo * 86_400_000).toISOString().slice(0, 10),
      bytesServed: 100_000,
      listenedMs: 30_000,
      played: true,
      ...change,
    });

const pointsOf = async ({ entryId }: Entry) => {
  await workOutPoolChart();
  const [row] = await db().select().from(poolChart).where(eq(poolChart.entryId, entryId));
  return row?.points ?? null;
};
const top = async (genre: Genre | null = null) =>
  (await listPool({ genre, order: "top", page: 1 })).tracks.map((track) => track.title);

describe("who counts", () => {
  it("needs 5 listeners, and gives each one the same however often they play", async () => {
    const track = await inThePool();
    const people = await grownUp(5);
    for (const userId of people.slice(0, 4)) await heard(track, userId);
    // The same four, day after day.
    for (const daysAgo of [1, 2, 3]) {
      for (const userId of people.slice(0, 4)) await heard(track, userId, { daysAgo });
    }
    expect(await pointsOf(track)).toBeNull();

    await heard(track, people[4]!, { depth: 75 });
    expect(await pointsOf(track)).toBe(6);
    // A like and "I'd play it" are 2 points together.
    for (const reaction of ["like", "wouldPlay"] as const) {
      await reactInPool({ userId: people[0]!, entryId: track.entryId, reaction, on: true });
    }
    expect(await pointsOf(track)).toBe(8);
  });

  it("forgets what is older than 7 days, and what the server sent no sound for", async () => {
    const track = await inThePool();
    const [old, silent, short, pressed, ...others] = (await grownUp(9)) as [
      string,
      string,
      string,
      string,
      ...string[],
    ];
    for (const userId of others) await heard(track, userId, { daysAgo: 6 });
    expect(await pointsOf(track)).toBe(5);
    await heard(track, old, { daysAgo: 7 });
    await heard(track, silent, { bytesServed: 0 });
    await heard(track, short, { played: false, listenedMs: 4_000 });
    await reactInPool({ userId: pressed, entryId: track.entryId, reaction: "like", on: true });
    expect(await pointsOf(track)).toBe(5);
  });

  it("leaves out new, unconfirmed, suspended and blocked accounts", async () => {
    const track = await inThePool();
    const [unconfirmed, suspended, blocked, ...others] = (await grownUp(8)) as [
      string,
      string,
      string,
      ...string[],
    ];
    const young = await createListener();
    for (const userId of [unconfirmed, suspended, blocked, young, ...others]) {
      await heard(track, userId);
    }
    expect(await pointsOf(track)).toBe(8);
    await age([young]);
    expect(await pointsOf(track)).toBe(9);
    await db().update(user).set({ emailVerified: false }).where(eq(user.id, unconfirmed));
    await db().update(user).set({ suspendedAt: new Date() }).where(eq(user.id, suspended));
    await blockFromPool({ userId: blocked, adminUserId: track.userId, reason: "Adverts." });
    expect(await pointsOf(track)).toBe(6);
    // Another account of the blocked mailbox does not count either.
    await db().update(user).set({ email: "lena@example.com" }).where(eq(user.id, blocked));
    await db().update(user).set({ email: "lena+2@example.com" }).where(eq(user.id, others[0]!));
    expect(await pointsOf(track)).toBe(5);
  });

  it("counts several accounts of one mailbox as one listener", async () => {
    const track = await inThePool();
    const people = await grownUp(8);
    const spellings = [
      "lena.hart@gmail.com",
      "lenahart+dj@gmail.com",
      "l.e.n.a.hart@googlemail.com",
    ];
    for (const [at, email] of spellings.entries()) {
      await db().update(user).set({ email }).where(eq(user.id, people[at]!));
    }
    for (const userId of people.slice(0, 6)) await heard(track, userId);
    // Six accounts, four people.
    expect(await pointsOf(track)).toBeNull();
    await heard(track, people[6]!);
    await reactInPool({
      userId: people[0]!,
      entryId: track.entryId,
      reaction: "like",
      on: true,
    });
    await reactInPool({
      userId: people[1]!,
      entryId: track.entryId,
      reaction: "wouldPlay",
      on: true,
    });
    expect(await pointsOf(track)).toBe(7);
  });

  it("leaves out the artist, and another account of the artist's mailbox", async () => {
    const track = await inThePool(["techno"], "Night Drive", "nova.lights@gmail.com");
    await saveListenerProfile(track.userId, { publicName: "Nova", role: "dj", genres: ["techno"] });
    const [second, ...others] = (await grownUp(6)) as [string, ...string[]];
    await db().update(user).set({ email: "novalights+2@gmail.com" }).where(eq(user.id, second));
    await age([track.userId]);
    for (const userId of [track.userId, second, ...others]) await heard(track, userId);
    expect(await pointsOf(track)).toBe(5);
  });
});

describe("the artist's own voters", () => {
  it("do not count on a domain of their own, or with the address they send from", async () => {
    const track = await inThePool(["techno"], "Night Drive", "nova@novamusic.example");
    const people = await grownUp(9);
    for (const [at, userId] of people.slice(0, 4).entries()) {
      const email = at === 0 ? "promo@novamusic.example" : `nova+${at}@novamusic.example`;
      await db().update(user).set({ email }).where(eq(user.id, userId));
    }
    const accountId = await createChannelAccount(track.workspaceId, "sealed");
    await db()
      .update(channelAccount)
      .set({ fromEmail: "Promo@novamusic.example", lastVerifiedAt: new Date() })
      .where(eq(channelAccount.id, accountId));
    for (const userId of people) await heard(track, userId);
    expect(await pointsOf(track)).toBe(5);
  });
});

describe("the list", () => {
  it("has the most points first, then the later track, for all genres and for each", async () => {
    const first = await inThePool(["techno"], "First");
    const second = await inThePool(["house", "techno"], "Second");
    const third = await inThePool(["house"], "Third");
    await inThePool(["techno"], "Nobody heard it");
    const people = await grownUp(6);
    for (const userId of people.slice(0, 5)) {
      await heard(first, userId);
      await heard(second, userId);
    }
    for (const userId of people) await heard(third, userId);
    await workOutPoolChart();

    expect(await top()).toEqual(["Third", "Second", "First"]);
    expect(await top("techno")).toEqual(["Second", "First"]);
    expect(await listPool({ genre: null, order: "top", page: 7 })).toMatchObject({
      hasMore: false,
      workedOutAt: expect.any(Date),
      tracks: [{}, {}, {}],
    });
    expect((await listPool({ genre: null, order: "new", page: 1 })).tracks).toHaveLength(4);
    expect(await poolPlaces(second.workspaceId, second.trackId)).toEqual([
      { genre: null, place: 2 },
      { genre: "house", place: 2 },
      { genre: "techno", place: 1 },
    ]);
    expect(await poolPlaces(first.workspaceId, second.trackId)).toEqual([]);

    // Out at once, and the others move up, before the next hour.
    await takeOutOfPool(third.workspaceId, third.trackId);
    expect(await top()).toEqual(["Second", "First"]);
    expect(await poolPlaces(third.workspaceId, third.trackId)).toEqual([]);
    expect((await poolPlaces(second.workspaceId, second.trackId))[0]).toEqual({
      genre: null,
      place: 1,
    });
    await blockFromPool({ userId: second.userId, adminUserId: first.userId, reason: "Adverts." });
    expect(await top()).toEqual(["First"]);
  });

  it("is worked out twice at once without harm, and not at all while the pool is off", async () => {
    const track = await inThePool();
    for (const userId of await grownUp(5)) await heard(track, userId);
    expect(await Promise.all([workOutPoolChart(), workOutPoolChart()])).toEqual([1, 1]);
    expect(await top()).toEqual(["Night Drive"]);
    off = true;
    expect(await poolPlaces(track.workspaceId, track.trackId)).toEqual([]);
    expect(await workOutPoolChart()).toBeNull();
    off = false;
    expect(await db().select().from(poolChart)).toEqual([]);
  });
});
