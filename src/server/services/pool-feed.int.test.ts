import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, expect, it, vi } from "vitest";
import { createArtist, createListener, createUploaded } from "@tests/integration/pool";
import { db } from "@/server/db/client";
import { poolChart, poolEntry, poolListen, track } from "@/server/db/schema";
import type { Genre } from "@/server/domain/genres";
import type { ListenerRole } from "@/server/domain/listener-profile";
import { leavePool, listenerData, saveListenerProfile } from "./listeners";
import { putInPool, takeOutOfPool } from "./pool";
import {
  feedOrder,
  feedTracks,
  hiddenCount,
  hideTrack,
  offersFit,
  showAgain,
  type FeedView,
} from "./pool-feed";
import { reactInPool } from "./pool-results";

// The chart works as before, for the day it comes back (pool-no-chart.int.test.ts).
vi.mock("@/server/domain/pool-chart", async (load) => ({
  ...(await load<object>()),
  CHART_IS_SHOWN: true,
}));

beforeEach(() => db().delete(poolEntry));
afterAll(() => rm(process.env.UPLOADS_DIR ?? "", { recursive: true, force: true }));

async function inThePool(title: string, genres: Genre[] = ["techno"], daysAgo = 0, days = 14) {
  const artist = await createArtist();
  const trackId = await createUploaded(artist.workspaceId, title);
  await putInPool({ ...artist, trackId, genres, days });
  const [entry] = await db()
    .update(poolEntry)
    .set({
      startsAt: sql`${poolEntry.startsAt} - make_interval(days => ${daysAgo})`,
      endsAt: sql`${poolEntry.endsAt} - make_interval(days => ${daysAgo})`,
    })
    .where(eq(poolEntry.trackId, trackId))
    .returning();
  return { ...artist, trackId, entryId: entry!.id };
}
type Entry = Awaited<ReturnType<typeof inThePool>>;

const play = (
  { entryId, workspaceId }: Entry,
  userId: string,
  change: Partial<typeof poolListen.$inferInsert> = {},
) =>
  db()
    .insert(poolListen)
    .values({ entryId, workspaceId, userId, day: "2026-12-30", played: true, ...change });

const titles = async (userId: string, view: Partial<FeedView> = {}) => {
  const { entryIds } = await feedOrder(userId, { order: "new", genres: null, ...view });
  return (await feedTracks(userId, entryIds)).map((one) => one.title);
};
const seenBy = async (userId: string, { entryId }: Entry) =>
  (await feedTracks(userId, [entryId]))[0]!;

it("puts what this listener has not heard first", async () => {
  const old = await inThePool("Old", ["house"], 5);
  const fresh = await inThePool("Fresh", ["techno"], 1);
  await inThePool("Middle", ["techno", "house"], 3);
  const [mara, jo] = [await createListener(), await createListener()];
  await play(fresh, mara);
  // Opened for a moment: not heard.
  await play(old, mara, { played: false });
  expect(await titles(mara)).toEqual(["Middle", "Old", "Fresh"]);
  expect(await titles(jo)).toEqual(["Fresh", "Middle", "Old"]);
  expect(await titles(jo, { order: "ending" })).toEqual(["Old", "Middle", "Fresh"]);
  expect(await titles(jo, { genres: ["house"] })).toEqual(["Middle", "Old"]);
  expect(await titles(jo, { genres: ["house", "techno"] })).toEqual(["Fresh", "Middle", "Old"]);
  expect(await titles(jo, { genres: ["trance"] })).toEqual([]);
  expect((await seenBy(mara, fresh)).heard).toBe(true);
  expect((await seenBy(mara, old)).heard).toBe(false);
});

const says = ({ trackId }: Entry, bpm: number | null, musicalKey: string | null) =>
  db().update(track).set({ bpm, musicalKey }).where(eq(track.id, trackId));

it("leaves out what does not mix with a tempo and a key, and changes no order", async () => {
  const [first, half, slow, silent] = [
    await inThePool("First", ["techno"], 1),
    await inThePool("Half", ["house"], 2),
    await inThePool("Slow", ["techno"], 3),
    await inThePool("Silent", ["techno"], 4),
  ];
  await says(first, 140, "A minor");
  await says(half, 70, "8B");
  await says(slow, 110, "Am");
  const mara = await createListener();
  const fit = { bpm: 140, key: { number: 8, minor: true } };
  expect(await titles(mara, { fit })).toEqual(["First", "Half"]);
  expect(await titles(mara, { fit, order: "ending" })).toEqual(["Half", "First"]);
  expect(await titles(mara, { fit, genres: ["house"] })).toEqual(["Half"]);
  expect(await titles(mara, { fit: { bpm: null, key: fit.key } })).toEqual([
    "First",
    "Half",
    "Slow",
  ]);
  expect(await titles(mara, { fit: { bpm: 200, key: null } })).toEqual([]);

  // A filter that everything passes leaves "For you" as it is.
  await says(silent, 140, "Am");
  await says(slow, 140, "Em");
  expect(await titles(mara, { fit, order: "forYou" })).toEqual(
    await titles(mara, { order: "forYou" }),
  );
  // The Top 10 is the same for everybody.
  await db().insert(poolChart).values({
    entryId: silent.entryId,
    workspaceId: silent.workspaceId,
    points: 5,
    workedOutAt: new Date(),
  });
  expect(await titles(mara, { fit: { bpm: 200, key: null }, order: "top" })).toEqual(["Silent"]);
});

it("offers the filter once ten tracks say their tempo and a key it knows", async () => {
  const entries: Entry[] = [];
  for (let index = 0; index < 10; index += 1) entries.push(await inThePool(`Track ${index}`));
  for (const entry of entries.slice(1)) await says(entry, 124, "Am");
  expect(await offersFit()).toBe(false);
  await says(entries[0]!, 124, "loud");
  expect(await offersFit()).toBe(false);
  await says(entries[0]!, 124, "8A");
  expect(await offersFit()).toBe(true);
  await takeOutOfPool(entries[1]!.workspaceId, entries[1]!.trackId);
  expect(await offersFit()).toBe(false);
});

it("gives the tracks in the order asked for, without the ones that left meanwhile", async () => {
  const [one, two, three] = [
    await inThePool("One"),
    await inThePool("Two"),
    await inThePool("Three"),
  ];
  const mara = await createListener();
  await takeOutOfPool(two.workspaceId, two.trackId);
  const asked = [three.entryId, two.entryId, randomUUID(), one.entryId];
  const tracks = await feedTracks(mara, asked);
  expect(tracks.map((found) => found.title)).toEqual(["Three", "One"]);
  expect(await feedTracks(mara, [])).toEqual([]);
  // Nothing that names the workspace, the account, the track itself or a file.
  expect(JSON.stringify(tracks)).not.toMatch(
    new RegExp(`${one.workspaceId}|${one.userId}|${one.trackId}|Account name|master|\\.mp3`),
  );
});

it("leaves out what somebody does not want, for them alone, until they want it back", async () => {
  const [one, two] = [await inThePool("One", ["techno"], 1), await inThePool("Two")];
  const [mara, jo] = [await createListener(), await createListener()];
  expect(await hideTrack(mara, one.entryId)).toBe(true);
  expect(await hideTrack(mara, one.entryId)).toBe(true);
  expect(await hideTrack(mara, two.entryId)).toBe(true);
  expect(await titles(mara)).toEqual([]);
  expect(await titles(jo)).toEqual(["Two", "One"]);
  expect(await hiddenCount(mara)).toBe(2);
  // Renamed since: a listener's file only tells what the pool showed.
  await db().update(track).set({ title: "Secret" }).where(eq(track.id, two.trackId));
  const { notForMe } = (await listenerData(mara))!;
  expect(notForMe.map((row) => row.track).sort()).toEqual(["One", "Two"]);
  await db().update(track).set({ title: "Two" }).where(eq(track.id, two.trackId));

  await showAgain(mara, one.entryId);
  expect(await titles(mara)).toEqual(["One"]);
  // Another stay of the same track is the same track.
  await takeOutOfPool(two.workspaceId, two.trackId);
  await db()
    .update(poolEntry)
    .set({ closedAt: sql`now() - interval '40 days'` })
    .where(eq(poolEntry.id, two.entryId));
  await putInPool({ ...two, genres: ["techno"], days: 7 });
  expect(await titles(mara)).toEqual(["One"]);
  await showAgain(mara, null);
  expect(await titles(mara)).toEqual(["Two", "One"]);

  // Their own track is not theirs to hide, and a stranger to the pool hides nothing.
  expect(await hideTrack(one.userId, one.entryId)).toBe(false);
  expect(await hideTrack(mara, randomUUID())).toBe(false);
  await hideTrack(jo, one.entryId);
  await leavePool({ userId: jo, signedInAt: new Date() });
  expect(await hiddenCount(jo)).toBe(0);
});

it("shows three numbers from 5 listeners on, and all of them only to the artist", async () => {
  const night = await inThePool("Night");
  const roles: ListenerRole[] = ["dj", "dj", "dj", "label"];
  const people = await Promise.all(
    roles.map(async (role) => {
      const userId = await createListener();
      await saveListenerProfile(userId, { publicName: "Mara", role, genres: ["techno"] });
      return userId;
    }),
  );
  for (const userId of people) await play(night, userId);
  await play(night, people[0]!, { day: "2026-12-31", depth: 75, wentOn: true });
  await reactInPool({ userId: people[0]!, entryId: night.entryId, reaction: "like", on: true });
  const mara = await createListener();
  expect(await seenBy(mara, night)).toMatchObject({ numbers: null, own: null, heard: false });

  await play(night, mara);
  await reactInPool({ userId: mara, entryId: night.entryId, reaction: "wouldPlay", on: true });
  await db().insert(poolChart).values({
    entryId: night.entryId,
    workspaceId: night.workspaceId,
    points: 5,
    workedOutAt: new Date(),
  });
  const seen = await seenBy(mara, night);
  expect(seen).toMatchObject({
    marks: { like: false, wouldPlay: true },
    heard: true,
    own: null,
  });
  expect(seen.numbers).toEqual({ listeners: 5, likes: 1, wouldPlay: 1 });
  expect((await seenBy(night.userId, night)).own).toEqual({
    listeners: 5,
    plays: 6,
    heardMost: 1,
    wentOn: 1,
    likes: 1,
    wouldPlay: 1,
    place: 1,
    trackId: night.trackId,
    roles: [{ role: "others", listeners: 5 }],
  });
});

it("keeps the places of the Top 10, also of tracks somebody hid", async () => {
  const [one, two] = [await inThePool("One", ["house"]), await inThePool("Two")];
  await inThePool("No points");
  const workedOutAt = new Date("2026-12-31T08:00:00Z");
  const points = (entry: Entry, value: number) => ({
    entryId: entry.entryId,
    workspaceId: entry.workspaceId,
    points: value,
    workedOutAt,
  });
  await db()
    .insert(poolChart)
    .values([points(one, 9), points(two, 7)]);
  const mara = await createListener();
  await play(one, mara);
  await hideTrack(mara, one.entryId);
  expect(await titles(mara, { order: "top" })).toEqual(["One", "Two"]);
  expect(await titles(mara, { order: "top", genres: ["techno"] })).toEqual(["Two"]);
  expect((await feedOrder(mara, { order: "top", genres: null })).workedOutAt).toEqual(workedOutAt);
});

it("tells tempo and key when the artist wrote them", async () => {
  const night = await inThePool("Night");
  const mara = await createListener();
  expect(await seenBy(mara, night)).toMatchObject({ bpm: null, musicalKey: null });
  await db()
    .update(track)
    .set({ bpm: 128, musicalKey: "A minor" })
    .where(eq(track.id, night.trackId));
  expect(await seenBy(mara, night)).toMatchObject({ bpm: 128, musicalKey: "A minor" });
});
