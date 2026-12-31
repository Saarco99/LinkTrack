import { rm } from "node:fs/promises";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createArtist, createListener, createUploaded } from "@tests/integration/pool";
import { signListenSession } from "@/server/crypto/listening";
import { db } from "@/server/db/client";
import { poolEntry, poolListen, poolReaction, trackAudio } from "@/server/db/schema";
import { leavePool, listenerData, saveListenerProfile } from "./listeners";
import { putInPool, takeOutOfPool } from "./pool";
import { marksOf, poolResults, reactInPool, recordPoolBeacon } from "./pool-results";

beforeEach(() => db().delete(poolEntry));
afterAll(() => rm(process.env.UPLOADS_DIR ?? "", { recursive: true, force: true }));

const LENGTH_MS = 200_000;

async function inThePool() {
  const artist = await createArtist();
  const trackId = await createUploaded(artist.workspaceId);
  await db()
    .update(trackAudio)
    .set({ durationMs: LENGTH_MS })
    .where(eq(trackAudio.trackId, trackId));
  await putInPool({ ...artist, trackId, genres: ["techno"], days: 14 });
  const [entry] = await db().select().from(poolEntry).where(eq(poolEntry.trackId, trackId));
  return { ...artist, trackId, entryId: entry!.id };
}

/** One visit whose page opened `openForMs` ago. */
function visit(userId: string, openForMs = 10 * 60_000) {
  const sid = signListenSession(userId, new Date(Date.now() - openForMs));
  return (track: string, listenedMs: number, events: string[] = ["play_start"]) =>
    recordPoolBeacon({ userId, body: { sid, visible: true, events, listenedMs, track } });
}

const rowsOf = (entryId: string) =>
  db()
    .select({
      listenedMs: poolListen.listenedMs,
      played: poolListen.played,
      depth: poolListen.depth,
    })
    .from(poolListen)
    .where(eq(poolListen.entryId, entryId));
const NOTHING = { listeners: 0, plays: 0, heardMost: 0, wentOn: 0, likes: 0, wouldPlay: 0 };

describe("listening in the pool", () => {
  it("is a play after more than 5 seconds, one for each person and day", async () => {
    const { workspaceId, trackId, entryId } = await inThePool();
    const mara = await createListener();
    const listen = visit(mara);
    await listen(entryId, 5_000);
    expect(await poolResults(workspaceId, trackId)).toEqual(NOTHING);
    await listen(entryId, 5_100);
    await listen(entryId, 60_000, ["progress_25"]);
    // Another visit on the same day: the longest one counts, not the sum.
    await visit(mara)(entryId, 50_000);
    expect(await rowsOf(entryId)).toEqual([{ listenedMs: 60_000, played: true, depth: 25 }]);
    await visit(await createListener())(entryId, 190_000, [
      "play_start",
      "progress_25",
      "progress_50",
      "progress_75",
      "complete",
    ]);
    expect(await poolResults(workspaceId, trackId)).toEqual({
      ...NOTHING,
      listeners: 2,
      plays: 2,
      heardMost: 1,
    });
  });

  it("does not believe a jump to the end, or more than the page was open", async () => {
    const { workspaceId, trackId, entryId } = await inThePool();
    const mara = await createListener();
    await visit(mara)(entryId, 8_000, ["play_start", "progress_75", "complete"]);
    expect(await rowsOf(entryId)).toEqual([{ listenedMs: 8_000, played: true, depth: 0 }]);
    const jo = await createListener();
    await visit(jo, 1_000)(entryId, 180_000, ["play_start", "progress_75"]);
    expect(await poolResults(workspaceId, trackId)).toEqual({
      ...NOTHING,
      listeners: 1,
      plays: 1,
    });
  });

  it("keeps one visit on one day when it goes on past midnight", async () => {
    const { entryId } = await inThePool();
    const mara = await createListener();
    const opened = new Date("2027-03-04T23:58:00Z");
    const report = (minutes: number, listenedMs: number, events: string[]) =>
      recordPoolBeacon({
        userId: mara,
        now: new Date(opened.getTime() + minutes * 60_000),
        body: {
          sid: signListenSession(mara, opened),
          visible: true,
          events,
          listenedMs,
          track: entryId,
        },
      });
    await report(1, 55_000, ["play_start", "progress_25"]);
    await report(4, 160_000, ["progress_50", "progress_75"]);
    expect(await db().select().from(poolListen)).toMatchObject([
      { day: "2027-03-04", listenedMs: 160_000, played: true, depth: 75 },
    ]);
  });

  it("counts everybody once who went on from the short to the full track", async () => {
    const { workspaceId, trackId, entryId } = await inThePool();
    const [mara, jo] = [await createListener(), await createListener()];
    const report = (userId: string, listenedMs: number, more: object = {}) =>
      recordPoolBeacon({
        userId,
        body: {
          sid: signListenSession(userId, new Date(Date.now() - 600_000)),
          visible: true,
          events: ["play_start"],
          listenedMs,
          track: entryId,
          ...more,
        },
      });
    await report(jo, 45_000);
    // Never without a play.
    await report(mara, 4_000, { wentOn: true });
    expect((await poolResults(workspaceId, trackId))?.wentOn).toBe(0);
    await report(mara, 60_000);
    await report(mara, 60_000, { wentOn: true });
    // A later report without it takes nothing back.
    await report(mara, 70_000);
    expect(await poolResults(workspaceId, trackId)).toMatchObject({ listeners: 2, wentOn: 1 });
    await leavePool({ userId: mara, signedInAt: new Date() });
    expect(await poolResults(workspaceId, trackId)).toMatchObject({ listeners: 2, wentOn: 1 });
  });

  it("is nothing for a page that is only open, and no listener after a few seconds", async () => {
    const { workspaceId, trackId, entryId } = await inThePool();
    const listen = visit(await createListener());
    await listen(entryId, 0, ["page_view"]);
    expect(await rowsOf(entryId)).toEqual([]);
    // A few seconds only say that the track was shown, for the order of the feed.
    await listen(entryId, 3_000, []);
    expect(await rowsOf(entryId)).toEqual([{ listenedMs: 0, played: false, depth: 0 }]);
    expect(await poolResults(workspaceId, trackId)).toMatchObject(NOTHING);
  });

  it("keeps what was reached when two reports arrive at once", async () => {
    const { entryId } = await inThePool();
    const listen = visit(await createListener());
    await Promise.all([
      listen(entryId, 110_000, ["play_start", "progress_25", "progress_50"]),
      listen(entryId, 20_000),
    ]);
    expect(await rowsOf(entryId)).toEqual([{ listenedMs: 110_000, played: true, depth: 50 }]);
  });

  it("is refused from another person's page, for an own track, and after the end", async () => {
    const { workspaceId, userId, trackId, entryId } = await inThePool();
    const [mara, jo] = [await createListener(), await createListener()];
    const sid = signListenSession(mara, new Date(Date.now() - 60_000));
    const body = {
      sid,
      visible: true,
      events: ["play_start"],
      listenedMs: 30_000,
      track: entryId,
    };
    await recordPoolBeacon({ userId: jo, body });
    await recordPoolBeacon({ userId: mara, body: "nonsense" });
    await saveListenerProfile(userId, { publicName: "Nova", role: "producer", genres: [] });
    await visit(userId)(entryId, 30_000);
    await takeOutOfPool(workspaceId, trackId);
    await visit(mara)(entryId, 30_000);
    expect(await rowsOf(entryId)).toEqual([]);
  });
});

describe("pressing a button", () => {
  it("counts once, and a second press takes it back", async () => {
    const { workspaceId, trackId, entryId } = await inThePool();
    const mara = await createListener();
    const press = (reaction: "like" | "wouldPlay", on: boolean) =>
      reactInPool({ userId: mara, entryId, reaction, on });
    await Promise.all([press("like", true), press("like", true), press("wouldPlay", true)]);
    expect(await poolResults(workspaceId, trackId)).toEqual({ ...NOTHING, likes: 1, wouldPlay: 1 });
    await press("like", false);
    expect((await marksOf(mara, [entryId])).get(entryId)).toMatchObject({
      like: false,
      wouldPlay: true,
      own: false,
    });
    await press("like", true);
    await Promise.all([press("like", false), press("wouldPlay", false)]);
    expect(await db().select().from(poolReaction).where(eq(poolReaction.userId, mara))).toEqual([]);
  });

  it("does nothing on an own track, or on one that left", async () => {
    const { workspaceId, userId, trackId, entryId } = await inThePool();
    await saveListenerProfile(userId, { publicName: "Nova", role: "producer", genres: [] });
    const like = (id: string) =>
      reactInPool({ userId: id, entryId, reaction: "like" as const, on: true });
    expect(await like(userId)).toBe(false);
    expect((await marksOf(userId, [entryId])).get(entryId)?.own).toBe(true);
    await takeOutOfPool(workspaceId, trackId);
    expect(await like(await createListener())).toBe(false);
    expect(await poolResults(workspaceId, trackId)).toEqual(NOTHING);
  });
});

it("a listener who leaves takes no number away, and leaves no row", async () => {
  const { workspaceId, trackId, entryId } = await inThePool();
  const liked = await inThePool();
  const [mara, jo] = [await createListener(), await createListener()];
  for (const userId of [mara, jo]) {
    await visit(userId)(entryId, 160_000, ["play_start", "progress_75"]);
    await reactInPool({ userId, entryId, reaction: "like", on: true });
    // Pressed without playing it.
    await reactInPool({ userId, entryId: liked.entryId, reaction: "wouldPlay", on: true });
  }
  const before = await poolResults(workspaceId, trackId);
  expect(before).toEqual({
    listeners: 2,
    plays: 2,
    heardMost: 2,
    wentOn: 0,
    likes: 2,
    wouldPlay: 0,
  });
  expect(await listenerData(mara)).toMatchObject({
    heard: [{ track: "Night Drive", listenedMs: 160_000, countedAsPlay: true, heardPercent: 75 }],
    pressed: [{}, {}],
  });

  const signedInAt = new Date();
  await Promise.all([
    leavePool({ userId: mara, signedInAt }),
    leavePool({ userId: jo, signedInAt }),
  ]);
  expect(await poolResults(workspaceId, trackId)).toEqual(before);
  expect(await poolResults(liked.workspaceId, liked.trackId)).toEqual({ ...NOTHING, wouldPlay: 2 });
  expect(await rowsOf(entryId)).toEqual([]);
  expect(await db().select().from(poolReaction)).toEqual([]);
});

it("another workspace gets nothing, and a track that was never in has no numbers", async () => {
  const { trackId } = await inThePool();
  const other = await createArtist();
  expect(await poolResults(other.workspaceId, trackId)).toBeNull();
  expect(await poolResults(other.workspaceId, await createUploaded(other.workspaceId))).toBeNull();
});
