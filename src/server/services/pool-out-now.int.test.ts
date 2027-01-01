import { rm } from "node:fs/promises";
import { eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createArtist, createListener, createUploaded } from "@tests/integration/pool";
import { db } from "@/server/db/client";
import {
  poolBlock,
  poolEntry,
  poolHidden,
  poolNotification,
  poolReport,
  track as trackTable,
  user,
} from "@/server/db/schema";
import { readMineView } from "@/server/domain/pool-mine";
import { leavePool, listenerData } from "./listeners";
import * as listeners from "./listeners";
import { putInPool, takeOutOfPool } from "./pool";
import { blockChat, sendMessage } from "./pool-chats";
import { keepTrack, myTracks } from "./pool-history";
import { countNew, listNews } from "./pool-news";
import { listenersOffer, tellListenersOfReleases } from "./pool-out-now";
import { reactInPool } from "./pool-results";
import { saveReleaseDay, switchDueReleases, undoReleaseDay } from "./release-day";

// Fictional people and example.com addresses only (CLAUDE.md §9).

const BEATPORT = "https://www.beatport.com/track/night-drive/1";
const LINKS = [
  { url: BEATPORT, label: null },
  { url: "https://example.com/night-drive", label: "Everywhere" },
  { url: "https://example.com/more", label: null },
];
const BUTTONS = [
  { store: 1, label: "Beatport", url: BEATPORT },
  { store: 2, label: "Everywhere", url: "https://example.com/night-drive" },
  { store: 3, label: null, url: "https://example.com/more" },
];
const DAY_MS = 24 * 60 * 60 * 1000;
const dayFromNow = (days: number) =>
  new Date(Date.now() + days * DAY_MS).toISOString().slice(0, 10);

let off = false;
beforeEach(async () => {
  off = false;
  vi.spyOn(listeners, "poolIsOff").mockImplementation(() => off);
  vi.spyOn(listeners, "poolIsThereFor").mockResolvedValue(true);
  await db().delete(poolEntry);
});
afterEach(() => vi.restoreAllMocks());
afterAll(() => rm(process.env.UPLOADS_DIR ?? "", { recursive: true, force: true }));

async function inThePool() {
  const artist = await createArtist();
  const trackId = await createUploaded(artist.workspaceId, "Night Drive");
  await db()
    .update(trackTable)
    .set({ version: "Extended Mix", artistDisplay: "Nova Lights & Ivo" })
    .where(eq(trackTable.id, trackId));
  await putInPool({ ...artist, trackId, genres: ["techno"], days: 14 });
  const [entry] = await db().select().from(poolEntry).where(eq(poolEntry.trackId, trackId));
  return { ...artist, trackId, entryId: entry!.id };
}
type Stay = Awaited<ReturnType<typeof inThePool>>;

const react = (userId: string, { entryId }: Stay, on = true) =>
  reactInPool({ userId, entryId, reaction: "like", on });
async function fan(stay: Stay) {
  const userId = await createListener();
  await react(userId, stay);
  return userId;
}
/** The release day form. `tell`: the box; undefined where it is not shown. */
const release = (stay: Stay, { days = 0, tell }: { days?: number; tell?: boolean } = {}) =>
  saveReleaseDay(
    stay.workspaceId,
    stay.trackId,
    { releaseDate: dayFromNow(days), links: LINKS, tellListeners: tell },
    stay.userId,
  );
const offerOf = ({ workspaceId, trackId }: Stay) => listenersOffer(workspaceId, trackId);
const newsOf = async (userId: string) => (await listNews(userId, 1)).news;
const rowsOf = (userId: string) =>
  db().select().from(poolNotification).where(eq(poolNotification.userId, userId));
/** The second stay of the same track; the first one is over. */
async function again(stay: Stay): Promise<Stay> {
  await takeOutOfPool(stay.workspaceId, stay.trackId);
  const [row] = await db()
    .insert(poolEntry)
    .values({
      workspaceId: stay.workspaceId,
      trackId: stay.trackId,
      title: "Night Drive",
      genres: ["techno"],
      startsAt: sql`now() + interval '1 second'`,
      endsAt: sql`now() + interval '7 days'`,
    })
    .returning({ id: poolEntry.id });
  return { ...stay, entryId: row!.id };
}

describe("what the release day form offers", () => {
  it("is nothing for a track that was never in the pool, or while the pool is off", async () => {
    const artist = await createArtist();
    const trackId = await createUploaded(artist.workspaceId);
    expect(await listenersOffer(artist.workspaceId, trackId)).toBeNull();
    const stay = await inThePool();
    expect(await offerOf(stay)).toEqual({
      title: "Night Drive (Extended Mix)",
      artist: "Nova Lights & Ivo",
      listeners: 0,
      agreed: false,
      told: null,
    });
    expect(await listenersOffer(artist.workspaceId, stay.trackId)).toBeNull();
    off = true;
    expect(await offerOf(stay)).toBeNull();
  });

  it("counts people whose press stands, each once, in all stays", async () => {
    const first = await inThePool();
    const [both, plays] = [await fan(first), await createListener()];
    const second = await again(first);
    await react(both, second);
    await reactInPool({
      userId: plays,
      entryId: second.entryId,
      reaction: "wouldPlay",
      on: true,
    });
    // "Keep" is private: the artist does not learn of it, also not here.
    await keepTrack(await createListener(), second.entryId, true);
    expect(await offerOf(second)).toMatchObject({ listeners: 2 });
  });

  it("leaves out who took it back, hid it, or may not hear from the artist", async () => {
    const stay = await inThePool();
    const { entryId, trackId, workspaceId } = stay;
    const [stays, tookBack, hid, blocked, suspended, blockedArtist, blockedByArtist] =
      await Promise.all(Array.from({ length: 7 }, () => fan(stay)));
    await react(tookBack!, stay, false);
    await db().insert(poolHidden).values({ userId: hid!, workspaceId, trackId });
    await db().insert(poolBlock).values({ userId: blocked!, reason: "Adverts." });
    await db().update(user).set({ suspendedAt: new Date() }).where(eq(user.id, suspended!));
    for (const [userId, side] of [
      [blockedArtist!, "listener"],
      [blockedByArtist!, "artist"],
    ] as const) {
      const who = { userId, workspaceId: null };
      const sent = await sendMessage(who, { entryId, text: "Great drop." });
      if (!sent.ok) throw new Error("not sent");
      const blocker = side === "listener" ? who : { userId: stay.userId, workspaceId };
      await blockChat(blocker, { chatId: sent.chatId, on: true });
    }
    expect(await offerOf(stay)).toMatchObject({ listeners: 1 });
    await release(stay, { tell: true });
    expect(await tellListenersOfReleases()).toBe(1);
    expect(await newsOf(stays!)).toHaveLength(1);
    for (const userId of [tookBack, hid, blocked, suspended, blockedArtist, blockedByArtist]) {
      expect(await rowsOf(userId!)).toEqual([]);
    }
  });

  it("is nothing once an admin took the track out", async () => {
    const stay = await inThePool();
    await db()
      .update(poolEntry)
      .set({ removedAt: new Date(), removedReason: "Not theirs." })
      .where(eq(poolEntry.id, stay.entryId));
    expect(await offerOf(stay)).toBeNull();
  });
});

describe("the notice that a track is out", () => {
  it("needs the artist's yes, also where the release day was set before", async () => {
    const [asked, before] = [await inThePool(), await inThePool()];
    const [one, two] = [await fan(asked), await fan(before)];
    await release(asked, { tell: false });
    await release(before);
    expect(await tellListenersOfReleases()).toBe(0);
    expect(await rowsOf(one)).toEqual([]);
    expect(await rowsOf(two)).toEqual([]);
    // Saved again without the box being shown, nothing changes either.
    await release(before);
    expect(await offerOf(before)).toMatchObject({ agreed: false, told: null });
  });

  it("comes once, in the words the artist agreed to, with the store buttons", async () => {
    const stay = await inThePool();
    const userId = await fan(stay);
    await takeOutOfPool(stay.workspaceId, stay.trackId);
    await release(stay, { days: 3, tell: true });
    expect(await offerOf(stay)).toMatchObject({ listeners: 1, agreed: true, told: null });
    // Not before the day.
    expect(await tellListenersOfReleases()).toBe(0);
    // A working title from after the yes stays with the artist.
    await db()
      .update(trackTable)
      .set({ title: "ND master v7", artistDisplay: "Secret alias" })
      .where(eq(trackTable.id, stay.trackId));
    await switchDueReleases(new Date(Date.now() + 4 * DAY_MS));
    expect(await tellListenersOfReleases()).toBe(1);
    expect(await tellListenersOfReleases()).toBe(0);
    expect(await newsOf(userId)).toEqual([
      {
        id: expect.any(String),
        kind: "out_now",
        title: "Night Drive (Extended Mix)",
        artist: "Nova Lights & Ivo",
        number: null,
        trackId: null,
        entryId: null,
        links: BUTTONS,
        at: expect.any(Date),
        isNew: true,
        secondChance: false,
      },
    ]);
    expect(await countNew({ userId, workspaceId: null })).toMatchObject({ notifications: 1 });
    expect(await offerOf(stay)).toMatchObject({ agreed: true, told: 1 });
    expect((await listenerData(userId))?.notifications).toMatchObject([{ kind: "out_now" }]);
  });

  it("is one for somebody who liked two stays, and for two workers at once", async () => {
    const first = await inThePool();
    const userId = await fan(first);
    const second = await again(first);
    await react(userId, second);
    await release(second, { tell: true });
    const told = await Promise.all([tellListenersOfReleases(), tellListenersOfReleases()]);
    expect(told.toSorted()).toEqual([0, 1]);
    expect(await rowsOf(userId)).toMatchObject([{ kind: "out_now", entryId: second.entryId }]);
  });

  it("does not come again after another date, and is not shown while the track is not out", async () => {
    const stay = await inThePool();
    const userId = await fan(stay);
    await release(stay, { tell: true });
    await tellListenersOfReleases();
    // The notification list is kept for 60 days; the number on the track for good.
    await release(stay, { days: 3, tell: true });
    expect(await newsOf(userId)).toEqual([]);
    expect(await countNew({ userId, workspaceId: null })).toMatchObject({ notifications: 0 });
    const late = await fan(stay);
    await switchDueReleases(new Date(Date.now() + 4 * DAY_MS));
    expect(await tellListenersOfReleases()).toBe(0);
    expect(await newsOf(userId)).toHaveLength(1);
    expect(await rowsOf(late)).toEqual([]);
    await db().delete(poolNotification);
    await undoReleaseDay(stay.workspaceId, stay.trackId, stay.userId);
    await release(stay, { tell: true });
    expect(await tellListenersOfReleases()).toBe(0);
  });

  it("does not come after Not out yet, which takes the yes back", async () => {
    const stay = await inThePool();
    const userId = await fan(stay);
    await release(stay, { tell: true });
    await undoReleaseDay(stay.workspaceId, stay.trackId, stay.userId);
    expect(await offerOf(stay)).toMatchObject({ agreed: false });
    expect(await tellListenersOfReleases()).toBe(0);
    await release(stay);
    expect(await tellListenersOfReleases()).toBe(0);
    expect(await rowsOf(userId)).toEqual([]);
  });

  it("can still come when nobody liked the track the first time", async () => {
    const stay = await inThePool();
    await release(stay, { tell: true });
    expect(await tellListenersOfReleases()).toBe(0);
    const userId = await fan(stay);
    // The first time is done: a like of today is no reason for a notice.
    expect(await tellListenersOfReleases()).toBe(0);
    expect(await offerOf(stay)).toMatchObject({ listeners: 1, told: 0 });
    await release(stay, { tell: true });
    expect(await tellListenersOfReleases()).toBe(1);
    expect(await newsOf(userId)).toHaveLength(1);
  });

  it("waits while a report about the track is open, and never comes once it is taken out", async () => {
    const stay = await inThePool();
    const userId = await fan(stay);
    const { entryId, workspaceId } = stay;
    await db()
      .insert(poolReport)
      .values({ entryId, workspaceId, reporterUserId: userId, reason: "other", words: "Wrong" });
    await release(stay, { tell: true });
    expect(await tellListenersOfReleases()).toBe(0);
    expect(await offerOf(stay)).toMatchObject({ told: null });
    const decide = (decision: "kept" | "taken_out") =>
      db().update(poolReport).set({ decision, decidedAt: new Date() });
    await decide("taken_out");
    const removed = (removedAt: Date | null) =>
      db()
        .update(poolEntry)
        .set({ removedAt, removedReason: removedAt ? "Not theirs." : null });
    await removed(new Date());
    expect(await tellListenersOfReleases()).toBe(0);
    await removed(null);
    await decide("kept");
    expect(await tellListenersOfReleases()).toBe(1);
    // Taken out after the notice, it is not shown any more.
    await removed(new Date());
    expect(await newsOf(userId)).toEqual([]);
    expect(await countNew({ userId, workspaceId: null })).toMatchObject({ notifications: 0 });
  });

  it("does not come from an artist who is shut out, while the pool is off, or weeks late", async () => {
    const [shutOut, late] = [await inThePool(), await inThePool()];
    for (const stay of [shutOut, late]) {
      await fan(stay);
      await release(stay, { tell: true });
    }
    off = true;
    expect(await tellListenersOfReleases()).toBe(0);
    off = false;
    await db().insert(poolBlock).values({ userId: shutOut.userId, reason: "Adverts." });
    const weeksAgo = sql`now() - interval '15 days'`;
    await db().execute(sql`update track set released_at = ${weeksAgo} where id = ${late.trackId}`);
    await db().execute(
      sql`update pool_out_now set agreed_at = ${weeksAgo} where track_id = ${late.trackId}`,
    );
    expect(await tellListenersOfReleases()).toBe(0);
    // A yes of today is about today, also for a track that is out for weeks.
    await release(late, { tell: true });
    expect(await tellListenersOfReleases()).toBe(1);
  });

  it("goes with the listener side", async () => {
    const stay = await inThePool();
    await fan(stay);
    const artist = await createArtist();
    await listeners.saveListenerProfile(artist.userId, {
      publicName: "Ivo",
      role: "dj",
      genres: ["techno"],
    });
    await react(artist.userId, stay);
    await release(stay, { tell: true });
    expect(await tellListenersOfReleases()).toBe(2);
    await leavePool({ userId: artist.userId, signedInAt: new Date() });
    expect(await rowsOf(artist.userId)).toEqual([]);
  });
});

describe("My tracks, once a track is out", () => {
  it("has the store buttons and the released title, with the artist's yes only", async () => {
    const stay = await inThePool();
    const userId = await fan(stay);
    await db().execute(sql`insert into pool_listen (entry_id, workspace_id, user_id, day, played)
      values (${stay.entryId}, ${stay.workspaceId}, ${userId}, '2026-12-30', true)`);
    await takeOutOfPool(stay.workspaceId, stay.trackId);
    await release(stay, { tell: false });
    const both = async () => [
      ...(await myTracks(userId, readMineView({ show: "liked" }))).tracks,
      ...(await myTracks(userId, readMineView({ show: "played" }))).tracks,
    ];
    const asBefore = { title: "Night Drive", artist: "Nova Lights", links: [] };
    expect(await both()).toMatchObject([asBefore, asBefore]);
    await release(stay, { tell: true });
    const out = {
      title: "Night Drive (Extended Mix)",
      artist: "Nova Lights & Ivo",
      links: BUTTONS,
    };
    expect(await both()).toMatchObject([out, out]);
    await release(stay, { days: 3, tell: true });
    expect(await both()).toMatchObject([asBefore, asBefore]);
    await release(stay, { tell: true });
    await db()
      .update(poolEntry)
      .set({ removedAt: new Date(), removedReason: "Not theirs." })
      .where(eq(poolEntry.id, stay.entryId));
    const withheld = { title: null, artist: null, links: [] };
    expect(await both()).toMatchObject([withheld, withheld]);
  });
});
