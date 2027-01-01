import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSubscription } from "@tests/integration/fixtures";
import { createListener, POOL_FILE } from "@tests/integration/pool";
import {
  createPrivatePool,
  GETS_NOTHING,
  joinPool,
  type PrivatePoolMade,
} from "@tests/integration/private-pools";
import { signListenSession } from "@/server/crypto/listening";
import { db } from "@/server/db/client";
import {
  privatePoolListen,
  privatePoolTrack,
  track,
  trackAudio,
  workspaceTrafficDaily,
} from "@/server/db/schema";
import { AUDIO_CONTENT_TYPES } from "@/server/domain/audio";
import { STATEMENT_VERSION } from "@/server/domain/pool";
import { uploadVersion } from "@/server/domain/pool-full-track";
import {
  PRIVATE_LISTENER_BYTES_A_DAY,
  PRIVATE_TRACK_BYTES_A_DAY,
  type PrivatePoolsMode,
} from "@/server/domain/private-pool";
import { leavePool } from "./listeners";
import {
  recordPrivateBeacon,
  streamPrivateArtwork,
  streamPrivateTrack,
  tidyPrivateListens,
} from "./private-pool-sound";
import {
  addTrackToPrivatePool,
  listenersOfPrivateTrack,
  takeTrackOut,
} from "./private-pool-tracks";
import { leavePrivatePool, takeOutOfPrivatePool } from "./private-pools";

// Fictional people and example.com addresses only (CLAUDE.md §9).

const setting = vi.hoisted(() => ({ mode: "open" as PrivatePoolsMode }));
vi.mock("@/lib/env", async (original) => {
  const { env } = await original<typeof import("@/lib/env")>();
  return { env: () => ({ ...env(), PRIVATE_POOLS: setting.mode, PLANS_ENABLED: true }) };
});
const PICTURE = new Uint8Array([137, 80, 78, 71]);
beforeEach(() => {
  setting.mode = "open";
  vi.stubGlobal("fetch", async () =>
    Promise.resolve(new Response(PICTURE, { headers: { "content-type": "image/png" } })),
  );
});
afterEach(() => vi.unstubAllGlobals());
afterAll(() => rm(process.env.UPLOADS_DIR ?? "", { recursive: true, force: true }));

const LENGTH_MS = 200_000;

/** A pool with a track that has a length and a picture. */
async function createPool(file?: Buffer) {
  const made = await createPrivatePool(file);
  const [audio] = await db()
    .update(trackAudio)
    .set({ durationMs: LENGTH_MS })
    .where(eq(trackAudio.trackId, made.trackId))
    .returning({ id: trackAudio.id });
  await db()
    .update(track)
    .set({ artworkUrl: "https://example.com/cover.png" })
    .where(eq(track.id, made.trackId));
  return { ...made, version: uploadVersion(audio!.id) };
}
type Made = PrivatePoolMade & { version: string };

const ask = (
  { pool, id, version }: Made,
  userId: string,
  change: Partial<Parameters<typeof streamPrivateTrack>[0]> = {},
) =>
  streamPrivateTrack({
    userId,
    poolId: pool.id,
    placeId: id,
    version,
    range: null,
    ...change,
  });
const picture = ({ pool, id }: Made, userId: string, change = {}) =>
  streamPrivateArtwork({ userId, poolId: pool.id, placeId: id, ...change });
async function statusOf(answer: Promise<Response>): Promise<number> {
  const response = await answer;
  await response.body?.cancel();
  return response.status;
}
/** All of an answer that somebody could tell it from another one by. */
async function whole(answer: Promise<Response>) {
  const response = await answer;
  const body = Buffer.from(await response.arrayBuffer()).toString("hex");
  return { status: response.status, headers: [...response.headers], body };
}

/** One visit whose page opened `openForMs` ago. */
function visit(userId: string, openForMs = 10 * 60_000) {
  const sid = signListenSession(userId, new Date(Date.now() - openForMs));
  return (track: string, listenedMs: number, events: string[] = ["play_start"]) =>
    recordPrivateBeacon({ userId, body: { sid, visible: true, events, listenedMs, track } });
}

const rowsOf = (trackId: string) =>
  db()
    .select({
      listenedMs: privatePoolListen.listenedMs,
      played: privatePoolListen.played,
      depth: privatePoolListen.depth,
      bytesServed: privatePoolListen.bytesServed,
    })
    .from(privatePoolListen)
    .where(eq(privatePoolListen.trackId, trackId));
const bytesOf = async (trackId: string) => (await rowsOf(trackId))[0]?.bytesServed ?? 0;

describe("the sound, the picture and the report are nothing for anybody when", () => {
  for (const [why, prepare] of Object.entries(GETS_NOTHING)) {
    it(why, async () => {
      const made = await createPool();
      const { trackId, id, listenerId } = made;
      expect(await statusOf(ask(made, listenerId))).toBe(200);
      expect(await statusOf(picture(made, listenerId))).toBe(200);

      const userId = await prepare(made, setting);
      const gone = { status: 404, headers: [["cache-control", "no-store"]], body: "" };
      const neverWas = { poolId: randomUUID(), placeId: randomUUID() };
      for (const at of [{}, neverWas]) {
        expect(await whole(ask(made, userId, at))).toEqual(gone);
        expect(await whole(picture(made, userId, at))).toEqual(gone);
      }
      await visit(userId)(id, 30_000);
      expect(await rowsOf(trackId)).toEqual([]);
    });
  }
});

describe("the sound of a track", () => {
  it("is the lighter copy and never the upload, whole or in pieces, and is kept nowhere", async () => {
    const made = await createPool();
    for (const userId of [made.listenerId, made.maker.userId]) {
      const answer = await ask(made, userId);
      expect(answer.status).toBe(200);
      expect(answer.headers.get("content-type")).toBe("audio/mpeg");
      expect(answer.headers.get("cache-control")).toContain("no-store");
      expect(Buffer.from(await answer.arrayBuffer())).toEqual(POOL_FILE);
    }
    const piece = await ask(made, made.listenerId, { range: "bytes=4-9" });
    expect(piece.status).toBe(206);
    expect(Buffer.from(await piece.arrayBuffer())).toEqual(POOL_FILE.subarray(4, 10));
  });

  it("is an MP3 as it was uploaded", async () => {
    const made = await createPool();
    await db()
      .update(trackAudio)
      .set({
        contentType: AUDIO_CONTENT_TYPES.mp3,
        storageKey: sql`${trackAudio.streamKey}`,
        streamKey: null,
        streamSizeBytes: null,
      })
      .where(eq(trackAudio.trackId, made.trackId));
    const answer = await ask(made, made.listenerId);
    expect(Buffer.from(await answer.arrayBuffer())).toEqual(POOL_FILE);
  });

  it("has an address that fits: this pool, and the file the page was told of", async () => {
    const made = await createPool();
    const other = await createPool();
    await joinPool(other.pool, made.listenerId);
    const status = (change: Parameters<typeof ask>[2]) =>
      statusOf(ask(made, made.listenerId, change));
    expect(await status({})).toBe(200);
    expect(await status({ poolId: other.pool.id })).toBe(404);
    expect(await statusOf(picture(made, made.listenerId, { poolId: other.pool.id }))).toBe(404);
    expect(await status({ version: other.version })).toBe(404);
  });

  it("is counted for the person and the track of the day, and for the traffic of its artist", async () => {
    const made = await createPool();
    const { trackId, friend, listenerId } = made;
    await (await ask(made, listenerId)).arrayBuffer();
    await (await ask(made, listenerId, { range: "bytes=0-9" })).arrayBuffer();
    await expect.poll(() => bytesOf(trackId)).toBe(POOL_FILE.length + 10);
    // Nobody listened yet, as far as anybody knows.
    expect(await listenersOfPrivateTrack(friend.workspaceId, trackId)).toEqual([]);
    const [traffic] = await db()
      .select({ bytes: workspaceTrafficDaily.bytesServed })
      .from(workspaceTrafficDaily)
      .where(eq(workspaceTrafficDaily.workspaceId, friend.workspaceId));
    expect(traffic?.bytes).toBe(POOL_FILE.length + 10);
  });

  it("breaks off within seconds when somebody is taken out while it runs", async () => {
    const made = await createPool(Buffer.alloc(4_000_000, 7));
    const { maker, pool, listenerId, trackId } = made;
    const reader = (await ask(made, listenerId)).body!.getReader();
    expect((await reader.read()).done).toBe(false);
    await takeOutOfPrivatePool({ userId: maker.userId, poolId: pool.id, otherId: listenerId });
    await new Promise((resolve) => setTimeout(resolve, 2_100));
    await expect(reader.read()).rejects.toThrow("no longer allowed");
    // What was sent until then is counted, also for somebody who is out.
    await expect.poll(() => bytesOf(trackId)).toBeGreaterThan(0);
  });

  it("breaks off as well when the artist replaces the file", async () => {
    const made = await createPool(Buffer.alloc(4_000_000, 7));
    const reader = (await ask(made, made.listenerId)).body!.getReader();
    expect((await reader.read()).done).toBe(false);
    await db()
      .update(trackAudio)
      .set({ id: randomUUID() })
      .where(eq(trackAudio.trackId, made.trackId));
    await new Promise((resolve) => setTimeout(resolve, 2_100));
    await expect(reader.read()).rejects.toThrow("no longer allowed");
  });

  it("is open a few times at once for one person", async () => {
    const made = await createPool();
    const many = await Promise.all(Array.from({ length: 9 }, () => ask(made, made.listenerId)));
    expect(many.filter((answer) => answer.status === 200)).toHaveLength(6);
    expect(many.filter((answer) => answer.status === 429)).toHaveLength(3);
    await Promise.all(many.map((answer) => answer.body?.cancel()));
    for (let times = 0; times < 8; times += 1) {
      expect(await statusOf(ask(made, made.listenerId, { placeId: randomUUID() }))).toBe(404);
      const nothing = await ask(made, made.listenerId, { range: "bytes=99999999-" });
      expect(nothing.status).toBe(416);
    }
    await expect.poll(() => statusOf(ask(made, made.listenerId))).toBe(200);
  });
});

describe("the limits of a day", () => {
  const today = sql<string>`(now() at time zone 'utc')::date`;
  const got = ({ friend, trackId }: Made, userId: string, bytesServed: number, day = today) =>
    db()
      .insert(privatePoolListen)
      .values({ workspaceId: friend.workspaceId, trackId, userId, day, bytesServed })
      .onConflictDoUpdate({
        target: [privatePoolListen.trackId, privatePoolListen.userId, privatePoolListen.day],
        set: { bytesServed },
      });

  it("end one track for one person, and go by the day", async () => {
    const made = await createPool();
    const { listenerId, maker } = made;
    await got(made, listenerId, PRIVATE_TRACK_BYTES_A_DAY, sql`${today} - 1`);
    await got(made, listenerId, PRIVATE_TRACK_BYTES_A_DAY - 1);
    expect(await statusOf(ask(made, listenerId))).toBe(200);
    await got(made, listenerId, PRIVATE_TRACK_BYTES_A_DAY);
    expect(await statusOf(ask(made, listenerId))).toBe(429);
    expect(await statusOf(ask(made, maker.userId))).toBe(200);
  });

  it("are forgotten after two days, and a play is not", async () => {
    const made = await createPool();
    const { listenerId, maker, trackId } = made;
    await got(made, listenerId, 1_000, sql`${today} - 2`);
    await got(made, listenerId, 2_000, sql`${today} - 1`);
    await got(made, maker.userId, 3_000, sql`${today} - 2`);
    await db()
      .update(privatePoolListen)
      .set({ played: true, heardAt: new Date() })
      .where(eq(privatePoolListen.userId, maker.userId));
    setting.mode = "off";
    await tidyPrivateListens();
    const kept = (await rowsOf(trackId)).map(({ bytesServed }) => bytesServed);
    expect(kept.sort()).toEqual([2_000, 3_000]);
  });

  it("end everything for one person who got far too much of many tracks", async () => {
    const [made, ...others] = [await createPool(), await createPool(), await createPool()];
    for (const other of others) await got(other, made.listenerId, PRIVATE_LISTENER_BYTES_A_DAY / 2);
    expect(await statusOf(ask(made, made.listenerId))).toBe(429);
    expect(await statusOf(ask(made, made.maker.userId))).toBe(200);
  });

  it("are not there for the artist, whose own listening is stored nowhere", async () => {
    const made = await createPool();
    const other = await createPool();
    const { userId } = made.friend;
    await got(other, userId, PRIVATE_LISTENER_BYTES_A_DAY);
    const answer = await ask(made, userId);
    expect(answer.status).toBe(200);
    await answer.arrayBuffer();
    await visit(userId)(made.id, 60_000);
    // Long enough for the count of an answer to be there.
    await (await ask(made, made.listenerId)).arrayBuffer();
    await expect.poll(() => rowsOf(made.trackId)).toHaveLength(1);
    expect(await listenersOfPrivateTrack(made.friend.workspaceId, made.trackId)).toEqual([]);
  });
});

it("a picture is asked for again each time: the next person at a computer may be another one", async () => {
  const made = await createPool();
  const answer = await picture(made, made.listenerId);
  expect(answer.headers.get("cache-control")).toBe("private, no-store");
  expect(new Uint8Array(await answer.arrayBuffer())).toEqual(PICTURE);
  await db().update(track).set({ artworkUrl: null }).where(eq(track.id, made.trackId));
  expect((await picture(made, made.listenerId)).status).toBe(404);
});

describe("what a page reports", () => {
  it("is a play after more than 5 seconds, and the longest visit of the day counts", async () => {
    const { friend, trackId, id, listenerId } = await createPool();
    const listeners = () => listenersOfPrivateTrack(friend.workspaceId, trackId);
    const listen = visit(listenerId);
    await listen(id, 0, ["page_view"]);
    expect(await rowsOf(trackId)).toEqual([]);
    await listen(id, 5_000);
    expect(await listeners()).toEqual([]);
    await listen(id, 5_100);
    await listen(id, 110_000, ["progress_25", "progress_50"]);
    await visit(listenerId)(id, 40_000);
    expect(await rowsOf(trackId)).toEqual([
      { listenedMs: 110_000, played: true, depth: 50, bytesServed: 0 },
    ]);
    expect(await listeners()).toMatchObject([{ name: "Mara", depth: 50, listenedMs: 110_000 }]);
  });

  it("does not believe a jump to the end, or more than the page was open", async () => {
    const { trackId, id, listenerId, maker } = await createPool();
    await visit(listenerId)(id, 8_000, ["play_start", "progress_75", "complete"]);
    await visit(maker.userId, 1_000)(id, 180_000, ["play_start", "progress_75"]);
    expect(await rowsOf(trackId)).toMatchObject([{ listenedMs: 8_000, played: true, depth: 0 }]);
  });

  it("keeps the last time somebody listened, also when that was shorter than before", async () => {
    const { friend, trackId, id, listenerId } = await createPool();
    const report = (opened: string, now: string, listenedMs: number) =>
      recordPrivateBeacon({
        userId: listenerId,
        now: new Date(now),
        body: {
          sid: signListenSession(listenerId, new Date(opened)),
          visible: true,
          events: ["play_start"],
          listenedMs,
          track: id,
        },
      });
    const last = async () => {
      const [only, ...others] = await listenersOfPrivateTrack(friend.workspaceId, trackId);
      expect(others).toEqual([]);
      return [only?.listenedMs, only?.lastHeardAt.toISOString()];
    };
    await report("2027-03-04T09:00:00Z", "2027-03-04T09:03:00Z", 90_000);
    await report("2027-03-04T21:00:00Z", "2027-03-04T21:01:00Z", 30_000);
    expect(await last()).toEqual([90_000, "2027-03-04T21:01:00.000Z"]);
    // Pressed and stopped, or not to be believed: no listening.
    await report("2027-03-04T22:00:00Z", "2027-03-04T22:01:00Z", 3_000);
    await report("2027-03-04T23:00:00Z", "2027-03-04T23:00:01Z", 30_000);
    expect(await last()).toEqual([90_000, "2027-03-04T21:01:00.000Z"]);
    // A visit belongs to the day its page was opened.
    await report("2027-03-04T23:58:00Z", "2027-03-05T00:02:00Z", 100_000);
    expect(await last()).toEqual([100_000, "2027-03-05T00:02:00.000Z"]);
  });

  it("is one row for a track in two pools, also when both report at once", async () => {
    const made = await createPool();
    const { friend, listenerId, trackId, id } = made;
    const other = await createPool();
    await createSubscription(other.maker.workspaceId, { plan: "pro", status: "active" });
    for (const userId of [friend.userId, listenerId]) await joinPool(other.pool, userId);
    const added = await addTrackToPrivatePool({
      ...friend,
      poolId: other.pool.id,
      trackId,
      statementVersion: STATEMENT_VERSION,
    });
    expect(added).toEqual({ ok: true });
    const places = await db()
      .select({ id: privatePoolTrack.id })
      .from(privatePoolTrack)
      .where(eq(privatePoolTrack.trackId, trackId));
    const elsewhere = places.find((place) => place.id !== id)!.id;
    await Promise.all([
      visit(listenerId)(id, 110_000, ["play_start", "progress_25", "progress_50"]),
      visit(listenerId)(elsewhere, 20_000),
    ]);
    expect(await rowsOf(trackId)).toMatchObject([{ listenedMs: 110_000, depth: 50 }]);
  });

  it("is refused from another person's page, and for nonsense", async () => {
    const { trackId, id, listenerId, maker } = await createPool();
    const sid = signListenSession(maker.userId, new Date(Date.now() - 60_000));
    const body = { sid, visible: true, events: ["play_start"], listenedMs: 30_000, track: id };
    await recordPrivateBeacon({ userId: listenerId, body });
    await recordPrivateBeacon({ userId: listenerId, body: "nonsense" });
    await recordPrivateBeacon({ userId: listenerId, body: { ...body, track: undefined } });
    // The id of the track itself is not one of a place.
    await recordPrivateBeacon({ userId: maker.userId, body: { ...body, track: trackId } });
    expect(await rowsOf(trackId)).toEqual([]);
  });

  it("stays for the artist when somebody leaves or is taken out, and when the track is", async () => {
    const made = await createPool();
    const { pool, maker, friend, listenerId, trackId, id } = made;
    const other = await createListener();
    await joinPool(pool, other);
    for (const userId of [listenerId, other]) await visit(userId)(id, 30_000);
    await leavePrivatePool({ userId: listenerId, poolId: pool.id });
    await takeOutOfPrivatePool({ userId: maker.userId, poolId: pool.id, otherId: other });
    await takeTrackOut({ userId: maker.userId, poolId: pool.id, placeId: id });
    for (const userId of [listenerId, other]) await visit(userId)(id, 90_000);
    const heard = () => listenersOfPrivateTrack(friend.workspaceId, trackId);
    expect(await heard()).toMatchObject([{ listenedMs: 30_000 }, { listenedMs: 30_000 }]);
    // It goes with the listener side.
    await leavePool({ userId: other, signedInAt: new Date() });
    expect(await heard()).toHaveLength(1);
  });
});
