import { rm } from "node:fs/promises";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, expect, it } from "vitest";
import { createArtist, createListener, createUploaded } from "@tests/integration/pool";
import { signListenSession } from "@/server/crypto/listening";
import { db } from "@/server/db/client";
import { poolCurve, poolEntry, poolListen, trackAudio } from "@/server/db/schema";
import { partLength } from "@/server/domain/listening/heat-map";
import { CURVE_FROM } from "@/server/domain/pool-curve";
import { leavePool, listenerData, saveListenerProfile } from "./listeners";
import { moveClip, putInPool } from "./pool";
import { poolCurves } from "./pool-curves";
import { clearHistory } from "./pool-history";
import { recordPoolBeacon } from "./pool-results";

beforeEach(() => db().delete(poolEntry));
afterAll(() => rm(process.env.UPLOADS_DIR ?? "", { recursive: true, force: true }));

const LENGTH_MS = 200_000;
/** The short is from 0:30 to 1:15. */
const CLIP_START = 30;

async function inThePool() {
  const artist = await createArtist();
  const trackId = await createUploaded(artist.workspaceId);
  await db()
    .update(trackAudio)
    .set({ durationMs: LENGTH_MS })
    .where(eq(trackAudio.trackId, trackId));
  await putInPool({ ...artist, trackId, genres: ["techno"], days: 14, clipStart: CLIP_START });
  const [entry] = await db().select().from(poolEntry).where(eq(poolEntry.trackId, trackId));
  return { ...artist, trackId, entryId: entry!.id };
}

type Runs = [fromSecond: number, toSecond: number][];

/** Somebody hears these seconds of a track, and goes on to the next one. */
function hears(userId: string, entryId: string, runs: Runs, more: object = {}, now = new Date()) {
  const heard = runs.map(([from, to]) => [from * 1000, to * 1000, 1]);
  return recordPoolBeacon({
    userId,
    now,
    body: {
      sid: signListenSession(userId, new Date(now.getTime() - 600_000)),
      visible: true,
      events: ["play_start"],
      listenedMs: runs.reduce((sum, [from, to]) => sum + (to - from) * 1000, 0),
      heard,
      heardLengthMs: LENGTH_MS,
      track: entryId,
      stopped: true,
      ...more,
    },
  });
}

/** What the table keeps: how many people, and the seconds that each number of them heard. */
async function kept(entryId: string, kind: "short" | "full" = "short") {
  const [row] = await db()
    .select()
    .from(poolCurve)
    .where(and(eq(poolCurve.entryId, entryId), eq(poolCurve.kind, kind)));
  return row ? { listeners: row.listeners, seconds: row.heard } : null;
}
const times = (people: number, seconds: number) => Array<number>(seconds).fill(people);

it("adds up how many people heard each second of the short", async () => {
  const { entryId } = await inThePool();
  const [mara, jo, kim] = [await createListener(), await createListener(), await createListener()];
  await hears(mara, entryId, [[30, 50]]);
  // At once: none of them is lost.
  await Promise.all([hears(jo, entryId, [[30, 40]]), hears(kim, entryId, [[30, 75]])]);
  expect(await kept(entryId)).toEqual({
    listeners: 3,
    seconds: [...times(3, 10), ...times(2, 10), ...times(1, 25)],
  });
  // Nobody went on to the full track.
  expect(await kept(entryId, "full")).toBeNull();
});

it("counts everybody once, also on another day or when a report comes twice", async () => {
  const { entryId } = await inThePool();
  const mara = await createListener();
  await Promise.all([hears(mara, entryId, [[30, 40]]), hears(mara, entryId, [[30, 40]])]);
  await hears(mara, entryId, [[30, 75]]);
  await hears(mara, entryId, [[30, 75]], {}, new Date(Date.now() + 86_400_000));
  expect(await db().select().from(poolListen).where(eq(poolListen.userId, mara))).toHaveLength(2);
  expect(await kept(entryId)).toEqual({
    listeners: 1,
    seconds: [...times(1, 10), ...times(0, 35)],
  });
});

it("waits until they go on to something else, and leaves out what they jumped over", async () => {
  const { entryId } = await inThePool();
  const mara = await createListener();
  await hears(mara, entryId, [[30, 36]], { stopped: undefined });
  expect(await kept(entryId)).toBeNull();
  await hears(mara, entryId, [
    [30, 36],
    [70, 75],
  ]);
  expect(await kept(entryId)).toEqual({
    listeners: 1,
    seconds: [...times(1, 6), ...times(0, 34), ...times(1, 5)],
  });
});

it("does not count a few seconds, another file, or more than the page was open", async () => {
  const { workspaceId, trackId, entryId, userId } = await inThePool();
  const mara = await createListener();
  await hears(mara, entryId, [[30, 34]]);
  await hears(mara, entryId, [[30, 75]], { listenedMs: 9_000 });
  // The file before the newest upload.
  await hears(mara, entryId, [[30, 75]], { heardLengthMs: LENGTH_MS - 20_000 });
  const justOpened = signListenSession(mara, new Date());
  await hears(mara, entryId, [[30, 75]], { sid: justOpened });
  // Their own track.
  await saveListenerProfile(userId, { publicName: "Nova", role: "producer", genres: [] });
  await hears(userId, entryId, [[30, 75]]);
  expect(await kept(entryId)).toBeNull();
  expect(await poolCurves(workspaceId, trackId)).toEqual({
    short: { ready: false, listeners: 0 },
    full: { ready: false, listeners: 0 },
  });
});

it("has the whole track only of those who went on to it", async () => {
  const { entryId } = await inThePool();
  const [mara, jo] = [await createListener(), await createListener()];
  await hears(jo, entryId, [[30, 75]]);
  await hears(mara, entryId, [[30, 120]], { wentOn: true });
  expect(await kept(entryId)).toEqual({ listeners: 2, seconds: times(2, 45) });
  // Its parts are longer than a second: from 0:30 to 2:00, and nothing around it.
  const part = partLength(LENGTH_MS);
  const middles = Array.from({ length: Math.ceil(LENGTH_MS / part) }, (_, at) => (at + 0.5) * part);
  expect(await kept(entryId, "full")).toEqual({
    listeners: 1,
    seconds: middles.map((middle) => (middle > 30_000 && middle < 120_000 ? 1 : 0)),
  });
  // Jo goes on to it another time.
  await hears(jo, entryId, [[30, 90]], { wentOn: true });
  expect((await kept(entryId))?.listeners).toBe(2);
  expect((await kept(entryId, "full"))?.listeners).toBe(2);
});

it("starts again for other 45 seconds, and for another upload", async () => {
  const { workspaceId, trackId, entryId } = await inThePool();
  const mara = await createListener();
  await hears(mara, entryId, [[30, 90]], { wentOn: true });
  await moveClip(workspaceId, trackId, 60);
  expect((await poolCurves(workspaceId, trackId))?.short).toEqual({ ready: false, listeners: 0 });
  // The whole track is still the same.
  expect((await poolCurves(workspaceId, trackId))?.full).toEqual({ ready: false, listeners: 1 });
  await hears(mara, entryId, [[60, 80]]);
  expect(await kept(entryId)).toEqual({
    listeners: 1,
    seconds: [...times(1, 20), ...times(0, 25)],
  });

  await db()
    .update(trackAudio)
    .set({ id: sql`gen_random_uuid()` })
    .where(eq(trackAudio.trackId, trackId));
  expect(await poolCurves(workspaceId, trackId)).toEqual({
    short: { ready: false, listeners: 0 },
    full: { ready: false, listeners: 0 },
  });
});

it("is shown to its artist from ten people on, and to nobody else", async () => {
  const { workspaceId, trackId, entryId } = await inThePool();
  const people: string[] = [];
  for (let index = 0; index < CURVE_FROM; index += 1) people.push(await createListener());
  for (const userId of people.slice(1)) await hears(userId, entryId, [[30, 50]]);
  expect((await poolCurves(workspaceId, trackId))?.short).toEqual({
    ready: false,
    listeners: CURVE_FROM - 1,
  });
  await hears(people[0]!, entryId, [[30, 75]]);
  expect((await poolCurves(workspaceId, trackId))?.short).toMatchObject({
    ready: true,
    curve: {
      listeners: CURVE_FROM,
      mostStop: { startMs: 50_000, endMs: 51_000, people: CURVE_FROM - 1 },
    },
  });
  expect(await poolCurves((await createArtist()).workspaceId, trackId)).toBeNull();
});

it("keeps the totals when somebody clears their history or leaves, and nothing about them", async () => {
  const { entryId } = await inThePool();
  const [mara, jo] = [await createListener(), await createListener()];
  await hears(mara, entryId, [[30, 50]]);
  await hears(jo, entryId, [[30, 50]]);
  expect(await listenerData(mara)).toMatchObject({ heard: [{ countedInWherePeopleStop: true }] });
  await clearHistory(mara);
  // The same day again: no second person for the artist.
  await hears(mara, entryId, [[30, 75]]);
  await leavePool({ userId: jo, signedInAt: new Date() });
  expect(await kept(entryId)).toEqual({
    listeners: 2,
    seconds: [...times(2, 20), ...times(0, 25)],
  });
  expect(await db().select().from(poolListen).where(eq(poolListen.userId, jo))).toEqual([]);
});
