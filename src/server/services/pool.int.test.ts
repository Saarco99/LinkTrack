import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createSubscription, createTrack } from "@tests/integration/fixtures";
import {
  POOL_FILE,
  askForTrack,
  createArtist,
  createListener,
  createRegular,
  openFullTracks,
  createUploaded,
  inTheFeed,
} from "@tests/integration/pool";
import { db } from "@/server/db/client";
import { poolEntry, poolListen, track, trackAudio, user } from "@/server/db/schema";
import {
  ENTRY_BYTES_A_DAY,
  LISTENER_BYTES_A_DAY,
  STATEMENT_VERSION,
  type PutInPoolInput,
} from "@/server/domain/pool";
import { leavePool, listenerData, saveListenerProfile } from "./listeners";
import { putBackInPool, removeFromPool } from "./pool-reports";
import {
  getPoolStanding,
  isInPool,
  listPoolGenres,
  putInPool,
  streamPoolArtwork,
  takeOutOfPool,
} from "./pool";

// The plan decides how many tracks go in. `env()` reads this on its first use.
process.env.PLANS_ENABLED = "true";

const input: PutInPoolInput = { genres: ["techno", "minimal"], days: 14, takesMessages: true };

const put = (artist: { workspaceId: string; userId: string }, trackId: string, change = {}) =>
  putInPool({ ...artist, trackId, ...input, ...change });

async function entryOf(trackId: string): Promise<string> {
  const [row] = await db()
    .select({ id: poolEntry.id })
    .from(poolEntry)
    .where(eq(poolEntry.trackId, trackId))
    .orderBy(sql`${poolEntry.startsAt} desc`)
    .limit(1);
  return row!.id;
}

/** Moves the stay into the past, as if this many days had gone by. */
const daysPass = (trackId: string, days: number) =>
  db()
    .update(poolEntry)
    .set({
      startsAt: sql`${poolEntry.startsAt} - make_interval(days => ${days})`,
      endsAt: sql`${poolEntry.endsAt} - make_interval(days => ${days})`,
      closedAt: sql`${poolEntry.closedAt} - make_interval(days => ${days})`,
    })
    .where(eq(poolEntry.trackId, trackId));

/** So many new people play the newest stay of a track. */
async function playedBy(trackId: string, people: number): Promise<string[]> {
  const entryId = await entryOf(trackId);
  const [entry] = await db().select().from(poolEntry).where(eq(poolEntry.id, entryId));
  const userIds: string[] = [];
  for (let index = 0; index < people; index += 1) userIds.push(await createListener());
  if (people > 0) {
    await db()
      .insert(poolListen)
      .values(
        userIds.map((userId) => ({
          entryId,
          workspaceId: entry!.workspaceId,
          userId,
          day: "2026-12-30",
          played: true,
        })),
      );
  }
  return userIds;
}

const inPool = async (trackId: string) => {
  const id = await entryOf(trackId);
  return (await inTheFeed()).some((row) => row.entryId === id);
};
const stream = (entryId: string, userId: string, range: string | null = null) =>
  askForTrack({ entryId, userId, range });

beforeEach(() => db().delete(poolEntry));
afterAll(() => rm(process.env.UPLOADS_DIR ?? "", { recursive: true, force: true }));

describe("putting a track in the pool", () => {
  it("shows it to listeners until its time is over, then lets it rest for 30 days", async () => {
    const artist = await createArtist();
    const trackId = await createUploaded(artist.workspaceId);
    expect(await getPoolStanding(artist.workspaceId, trackId)).toEqual({
      state: "out",
      problem: null,
      reason: null,
      returnsUntil: null,
      restsUntil: null,
      allowed: 1,
      secondChance: null,
    });

    expect(await put(artist, trackId)).toEqual({ ok: true });
    expect(await getPoolStanding(artist.workspaceId, trackId)).toMatchObject({
      state: "in",
      genres: ["techno", "minimal"],
    });
    const tracks = await inTheFeed();
    expect(tracks).toHaveLength(1);
    expect(tracks[0]).toMatchObject({
      title: "Night Drive",
      artist: "Nova Lights",
      genres: ["techno", "minimal"],
      released: false,
      hasArtwork: false,
    });
    const day = 24 * 60 * 60 * 1000;
    expect(tracks[0]!.msLeft).toBeGreaterThan(13.9 * day);
    expect(tracks[0]!.msLeft).toBeLessThanOrEqual(14 * day);
    // Nothing that names the workspace, the account or a file.
    expect(JSON.stringify(tracks)).not.toMatch(
      new RegExp(`${artist.workspaceId}|Account name|${artist.userId}|${trackId}|master|\\.mp3`),
    );

    await playedBy(trackId, 5);
    await daysPass(trackId, 14);
    expect(await inPool(trackId)).toBe(false);
    expect(await getPoolStanding(artist.workspaceId, trackId)).toMatchObject({
      problem: "resting",
    });
    expect(await put(artist, trackId)).toEqual({ ok: false, code: "resting" });

    await daysPass(trackId, 30);
    expect(await put(artist, trackId)).toEqual({ ok: true });
    expect(await inPool(trackId)).toBe(true);
  });

  it("saves the tempo and the key for the track, and only when it goes in", async () => {
    const artist = await createArtist();
    const trackId = await createUploaded(artist.workspaceId);
    const other = await createUploaded(artist.workspaceId, "Slow Tide");
    const saved = async (id: string) => {
      const [row] = await db().select().from(track).where(eq(track.id, id));
      return [row!.bpm, row!.musicalKey];
    };
    await put(artist, trackId, { bpm: 124, musicalKey: "F minor" });
    expect(await saved(trackId)).toEqual([124, "F minor"]);
    expect(await saved(other)).toEqual([null, null]);
    // There is no room for a second one, so nothing about it changes.
    expect(await put(artist, other, { bpm: 90, musicalKey: "C" })).toEqual({
      ok: false,
      code: "full",
    });
    expect(await saved(other)).toEqual([null, null]);

    await daysPass(trackId, 14);
    await daysPass(trackId, 30);
    // Left out, they stay; emptied in the form, they go.
    expect(await put(artist, trackId)).toEqual({ ok: true });
    expect(await saved(trackId)).toEqual([124, "F minor"]);
    await daysPass(trackId, 14);
    await daysPass(trackId, 30);
    expect(await put(artist, trackId, { bpm: null, musicalKey: null })).toEqual({ ok: true });
    expect(await saved(trackId)).toEqual([null, null]);
  });

  it("keeps which statement the artist agreed to, when and who", async () => {
    const artist = await createArtist();
    const trackId = await createUploaded(artist.workspaceId);
    await put(artist, trackId);
    const [stay] = await db().select().from(poolEntry);
    expect(stay).toMatchObject({
      statementVersion: STATEMENT_VERSION,
      rightsConfirmedBy: artist.userId,
    });
    expect(Date.now() - stay!.startsAt.getTime()).toBeLessThan(60_000);
  });

  it("counts the rest from the moment it was taken out", async () => {
    const artist = await createArtist();
    const trackId = await createUploaded(artist.workspaceId);
    await put(artist, trackId, { days: 30 });
    await takeOutOfPool(artist.workspaceId, trackId);
    expect(await inPool(trackId)).toBe(false);
    await daysPass(trackId, 29);
    expect(await put(artist, trackId)).toEqual({ ok: false, code: "resting" });
    // The time it would have had is not over yet, and does not matter.
    await daysPass(trackId, 1);
    expect(await put(artist, trackId)).toEqual({ ok: true });
  });

  it("answers two presses at once with one stay", async () => {
    const artist = await createArtist();
    const trackId = await createUploaded(artist.workspaceId);
    expect(await Promise.all([1, 2, 3].map(() => put(artist, trackId)))).toEqual(
      [1, 2, 3].map(() => ({ ok: true })),
    );
    expect(await db().select().from(poolEntry)).toHaveLength(1);
  });

  it("keeps to the plan's number, also for tracks put in at the same moment", async () => {
    const artist = await createArtist();
    const trackIds = await Promise.all(
      ["One", "Two", "Three", "Four"].map((title) => createUploaded(artist.workspaceId, title)),
    );
    const first = await Promise.all(trackIds.map((trackId) => put(artist, trackId)));
    expect(first.filter((one) => one.ok)).toHaveLength(1);
    expect(first.filter((one) => !one.ok && one.code === "full")).toHaveLength(3);

    await createSubscription(artist.workspaceId, { plan: "pro", status: "active" });
    const more = await Promise.all(trackIds.map((trackId) => put(artist, trackId)));
    expect(more.filter((one) => one.ok)).toHaveLength(3);
    expect(await inTheFeed()).toHaveLength(3);
  });

  it("gives one person with two free accounts one place", async () => {
    // Only for mail companies where both addresses reach the same mailbox.
    const mailbox = randomUUID().replaceAll("-", "");
    const one = await createArtist(`${mailbox}@gmail.com`);
    const two = await createArtist(`${mailbox}+second@gmail.com`);
    const trackIds = [
      await createUploaded(one.workspaceId),
      await createUploaded(two.workspaceId),
    ] as const;
    const results = await Promise.all([put(one, trackIds[0]), put(two, trackIds[1])]);
    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(results).toContainEqual({ ok: false, code: "full" });
  });

  it("refuses a track without a file that listeners can get", async () => {
    const artist = await createArtist();
    const { workspaceId } = artist;
    expect(await put(artist, await createTrack(workspaceId))).toMatchObject({ code: "no_file" });

    const fresh = await createUploaded(workspaceId, "Fresh", null);
    expect(await put(artist, fresh)).toMatchObject({ code: "preparing" });
    await db()
      .update(trackAudio)
      .set({ streamFailedAt: new Date() })
      .where(eq(trackAudio.trackId, fresh));
    expect(await put(artist, fresh)).toMatchObject({ code: "failed" });

    const archived = await createUploaded(workspaceId, "Archived");
    await db().update(track).set({ archivedAt: new Date() }).where(eq(track.id, archived));
    expect(await put(artist, archived)).toMatchObject({ code: "archived" });
    expect(await db().select().from(poolEntry)).toEqual([]);
  });

  it("says when a track that is in cannot be heard, and why", async () => {
    const artist = await createArtist();
    const { workspaceId } = artist;
    const trackId = await createUploaded(workspaceId);
    await put(artist, trackId);
    const standing = () => getPoolStanding(workspaceId, trackId);
    expect(await standing()).toMatchObject({ state: "in", silent: null });
    await db().update(track).set({ archivedAt: new Date() }).where(eq(track.id, trackId));
    expect(await standing()).toMatchObject({ state: "in", silent: "archived" });
    await db().update(track).set({ archivedAt: null }).where(eq(track.id, trackId));
    await db().delete(trackAudio).where(eq(trackAudio.trackId, trackId));
    expect(await standing()).toMatchObject({ state: "in", silent: "no_file" });
    expect(await inPool(trackId)).toBe(false);
    expect(await isInPool(workspaceId, trackId)).toBe(true);
  });

  it("leaves another artist's track alone", async () => {
    const artist = await createArtist();
    const stranger = await createArtist();
    const trackId = await createUploaded(artist.workspaceId);
    expect(await put(stranger, trackId)).toEqual({ ok: false, code: "not_found" });
    expect(await getPoolStanding(stranger.workspaceId, trackId)).toBeNull();
    await put(artist, trackId);
    await takeOutOfPool(stranger.workspaceId, trackId);
    expect(await inPool(trackId)).toBe(true);
  });
});

describe("a second chance", () => {
  /** In for its whole time, with so many listeners. */
  async function ended(people: number, change: Partial<PutInPoolInput> = {}) {
    const artist = await createArtist();
    const trackId = await createUploaded(artist.workspaceId);
    await put(artist, trackId, change);
    const listeners = await playedBy(trackId, people);
    await daysPass(trackId, 14);
    const standing = () => getPoolStanding(artist.workspaceId, trackId);
    return { ...artist, artist, trackId, listeners, standing };
  }

  it("lets a track that few people heard in again at once, one time", async () => {
    const { artist, trackId, standing } = await ended(4, {
      genres: ["house"],
      clipStart: 0,
      takesMessages: false,
      downloads: "nobody",
      downloadFile: "upload",
    });
    expect(await standing()).toMatchObject({
      state: "out",
      problem: null,
      restsUntil: null,
      // What the form starts with: as it was last time.
      secondChance: {
        listeners: 4,
        genres: ["house"],
        clipStart: 0,
        takesMessages: false,
        downloads: "nobody",
        downloadFile: "upload",
      },
    });
    // Two open tabs: one more stay, and not two.
    expect(await Promise.all([put(artist, trackId), put(artist, trackId)])).toEqual([
      { ok: true },
      { ok: true },
    ]);
    const stays = await db().select().from(poolEntry).where(eq(poolEntry.trackId, trackId));
    expect(stays.map((stay) => stay.secondChance).toSorted()).toEqual([false, true]);
    expect(await inPool(trackId)).toBe(true);

    // Nobody heard the second one at all, and it rests all the same.
    await daysPass(trackId, 14);
    expect(await standing()).toMatchObject({ problem: "resting", secondChance: null });
    expect(await put(artist, trackId)).toEqual({ ok: false, code: "resting" });
    await daysPass(trackId, 30);
    expect(await put(artist, trackId)).toEqual({ ok: true });
    const again = await db().select().from(poolEntry).where(eq(poolEntry.trackId, trackId));
    expect(again.filter((stay) => stay.secondChance)).toHaveLength(1);
  });

  it("is gone when a tab presses late, after the second chance was taken and given up", async () => {
    const { artist, workspaceId, trackId } = await ended(0);
    expect(await put(artist, trackId)).toEqual({ ok: true });
    await takeOutOfPool(workspaceId, trackId);
    expect(await put(artist, trackId)).toEqual({ ok: false, code: "resting" });
  });

  it("is not there from 5 listeners on, also when some of them deleted their account", async () => {
    const { listeners, standing } = await ended(5);
    expect(await standing()).toMatchObject({ problem: "resting", secondChance: null });
    for (const userId of listeners.slice(0, 3)) {
      await leavePool({ userId, signedInAt: new Date() });
    }
    expect(await standing()).toMatchObject({ problem: "resting", secondChance: null });
  });

  it("is not there when the artist took it out early", async () => {
    const artist = await createArtist();
    const trackId = await createUploaded(artist.workspaceId);
    await put(artist, trackId);
    await takeOutOfPool(artist.workspaceId, trackId);
    const standing = () => getPoolStanding(artist.workspaceId, trackId);
    expect(await standing()).toMatchObject({ problem: "resting", secondChance: null });
    // Not later either, when the time it would have had is over.
    await daysPass(trackId, 14);
    expect(await standing()).toMatchObject({ problem: "resting", secondChance: null });
  });

  it("is not there while an admin keeps it out, and is once they take that back", async () => {
    const artist = await createArtist();
    const trackId = await createUploaded(artist.workspaceId);
    await put(artist, trackId);
    const adminUserId = (await createArtist()).userId;
    await removeFromPool({ trackId, adminUserId, reason: "AI made this." });
    await daysPass(trackId, 14);
    const standing = () => getPoolStanding(artist.workspaceId, trackId);
    expect(await standing()).toMatchObject({ problem: "removed", secondChance: null });
    expect(await put(artist, trackId)).toEqual({ ok: false, code: "removed" });
    await putBackInPool({ trackId, adminUserId });
    expect(await standing()).toMatchObject({ problem: null, secondChance: { listeners: 0 } });
  });

  it("keeps to the plan's number of tracks", async () => {
    const { artist, workspaceId, trackId, standing } = await ended(1);
    const other = await createUploaded(workspaceId, "Slow Tide");
    expect(await put(artist, other)).toEqual({ ok: true });
    expect(await standing()).toMatchObject({
      problem: "full",
      allowed: 1,
      secondChance: { listeners: 1 },
    });
    expect(await put(artist, trackId)).toEqual({ ok: false, code: "full" });
    await takeOutOfPool(workspaceId, other);
    expect(await put(artist, trackId)).toEqual({ ok: true });
  });
});

describe("the genres", () => {
  it("counts the tracks of each one", async () => {
    const [one, two] = [await createArtist(), await createArtist()];
    const long = await createUploaded(one.workspaceId, "Long");
    const short = await createUploaded(two.workspaceId, "Short");
    await put(one, long, { genres: ["house"] });
    await put(two, short, { genres: ["techno", "house"] });

    expect(await listPoolGenres()).toEqual([
      { genre: "house", tracks: 2 },
      { genre: "techno", tracks: 1 },
    ]);
  });
});

describe("listening", () => {
  it("sends the lighter copy, never the original, and counts what was sent", async () => {
    const artist = await createArtist();
    const trackId = await createUploaded(artist.workspaceId);
    await put(artist, trackId);
    const [entryId, userId] = [await entryOf(trackId), await createRegular()];

    const whole = await stream(entryId, userId);
    expect(whole.status).toBe(200);
    expect(whole.headers.get("content-type")).toBe("audio/mpeg");
    expect(whole.headers.get("cache-control")).toContain("no-store");
    expect(Buffer.from(await whole.arrayBuffer())).toEqual(POOL_FILE);
    const part = await stream(entryId, userId, "bytes=0-9");
    expect(part.status).toBe(206);
    await part.arrayBuffer();

    await expect
      .poll(async () => (await db().select().from(poolListen))[0]?.bytesServed)
      .toBe(POOL_FILE.length + 10);
    // The name it had in the pool: a later, private one is nobody's business.
    await db().update(track).set({ title: "Secret" }).where(eq(track.id, trackId));
    expect(await listenerData(userId)).toMatchObject({
      heard: [{ track: "Night Drive", bytesReceived: POOL_FILE.length + 10 }],
    });
  });

  it("stops at once for every reason a track can leave", async () => {
    const artist = await createArtist();
    const trackId = await createUploaded(artist.workspaceId);
    await put(artist, trackId);
    const [entryId, userId] = [await entryOf(trackId), await createRegular()];
    const status = async () => {
      const response = await stream(entryId, userId);
      await response.body?.cancel();
      const shown = (await inTheFeed()).length > 0;
      const art = (await streamPoolArtwork(entryId, userId)).status;
      return [response.status, shown, art];
    };
    // No artwork on this track: the answer for "none" and "not yours" is the same.
    expect(await status()).toEqual([200, true, 404]);

    const suspend = (suspendedAt: Date | null) =>
      db().update(user).set({ suspendedAt }).where(eq(user.id, artist.userId));
    await suspend(new Date());
    expect(await status()).toEqual([404, false, 404]);
    await suspend(null);

    const archive = (archivedAt: Date | null) =>
      db().update(track).set({ archivedAt }).where(eq(track.id, trackId));
    await archive(new Date());
    expect(await status()).toEqual([404, false, 404]);
    await archive(null);
    expect(await status()).toEqual([200, true, 404]);

    await takeOutOfPool(artist.workspaceId, trackId);
    expect(await status()).toEqual([404, false, 404]);
    expect((await stream(randomUUID(), userId)).status).toBe(404);
  });

  it("breaks off an answer that is running when the track is taken out", async () => {
    const artist = await createArtist();
    const trackId = await createUploaded(artist.workspaceId, "Long", Buffer.alloc(4_000_000, 7));
    await put(artist, trackId);
    const userId = await createRegular();
    const reader = (await stream(await entryOf(trackId), userId)).body!.getReader();
    expect((await reader.read()).done).toBe(false);
    await takeOutOfPool(artist.workspaceId, trackId);
    await new Promise((resolve) => setTimeout(resolve, 2_100));
    await expect(reader.read()).rejects.toThrow("no longer allowed");
    // What was sent until then is counted.
    await expect
      .poll(async () => (await db().select().from(poolListen))[0]?.bytesServed ?? 0)
      .toBeGreaterThan(0);
  });

  it("lets one listener have only a few answers open at once", async () => {
    const artist = await createArtist();
    const trackId = await createUploaded(artist.workspaceId);
    await put(artist, trackId);
    const [entryId, userId] = [await entryOf(trackId), await createRegular()];
    const open = [];
    for (let index = 0; index < 6; index += 1) open.push(await stream(entryId, userId));
    expect(open.map((response) => response.status)).toEqual([200, 200, 200, 200, 200, 200]);
    expect((await stream(entryId, userId)).status).toBe(429);
    await Promise.all(open.map((response) => response.body?.cancel()));
    const again = await stream(entryId, userId);
    expect(again.status).toBe(200);
    await again.body?.cancel();
  });

  it("stops for one listener, or for one track, after far too much in a day", async () => {
    const artist = await createArtist();
    const trackId = await createUploaded(artist.workspaceId);
    await put(artist, trackId);
    const entryId = await entryOf(trackId);
    const [greedy, other] = [await createRegular(), await createRegular()];
    const status = async (userId: string) => {
      const response = await stream(entryId, userId);
      await response.body?.cancel();
      return response.status;
    };
    const served = (bytesServed: number, daysAgo = 0) =>
      db()
        .insert(poolListen)
        .values({
          entryId,
          workspaceId: artist.workspaceId,
          userId: greedy,
          day: sql`(now() at time zone 'utc')::date - ${daysAgo}::int`,
          bytesServed,
        })
        .onConflictDoUpdate({
          target: [poolListen.entryId, poolListen.userId, poolListen.day],
          set: { bytesServed },
        });
    await served(ENTRY_BYTES_A_DAY, 1);
    expect(await status(greedy)).toBe(200);
    await served(LISTENER_BYTES_A_DAY);
    expect([await status(greedy), await status(other)]).toEqual([429, 200]);
    await served(ENTRY_BYTES_A_DAY);
    expect(await status(other)).toBe(429);
  });

  it("forgets what an artist heard when they leave the pool as a listener", async () => {
    const artist = await createArtist();
    const trackId = await createUploaded(artist.workspaceId);
    await put(artist, trackId);
    await saveListenerProfile(artist.userId, { publicName: "Nova", role: "producer", genres: [] });
    await openFullTracks(artist.userId);
    await (await stream(await entryOf(trackId), artist.userId)).arrayBuffer();
    await expect.poll(() => db().select().from(poolListen)).toHaveLength(1);
    await leavePool({ userId: artist.userId, signedInAt: new Date() });
    expect(await db().select().from(poolListen)).toEqual([]);
    expect(await inPool(trackId)).toBe(true);
  });
});
