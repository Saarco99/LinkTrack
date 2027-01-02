import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createPlayableTrack, createSubscription, createTrack } from "@tests/integration/fixtures";
import { createArtist, createListener, createUploaded } from "@tests/integration/pool";
import {
  block,
  createMusician,
  createPrivatePool,
  GETS_NOTHING,
  joinPool,
  removedByAdmin,
  type PrivatePoolMade,
} from "@tests/integration/private-pools";
import { db } from "@/server/db/client";
import {
  listenerProfile,
  privatePool,
  privatePoolLike,
  privatePoolListen,
  privatePoolTrack,
  track,
  trackAudio,
  workspaceMember,
  workspaceSubscription,
} from "@/server/db/schema";
import { audioLimits, compactPeaks } from "@/server/domain/audio";
import { STATEMENT_VERSION } from "@/server/domain/pool";
import type { PoolDownloadFile } from "@/server/domain/pool-download";
import { uploadVersion } from "@/server/domain/pool-full-track";
import { PRIVATE_POOL_TRACKS, type PrivatePoolsMode } from "@/server/domain/private-pool";
import { setTrackArchived } from "@/server/repositories/tracks";
import {
  addTrackToPrivatePool,
  listenersOfPrivateTrack,
  markPrivateTracksSeen,
  newPrivateTracks,
  placesOfTrack,
  PRIVATE_TRACKS_ON_A_PAGE,
  privatePoolTracks,
  setPrivateLike,
  takeOwnTrackOut,
  takeTrackOut,
  tracksToAdd,
} from "./private-pool-tracks";
import {
  changePrivatePool,
  leavePrivatePool,
  makePrivatePool,
  setManager,
  takeOutOfPrivatePool,
} from "./private-pools";

// Fictional people and example.com addresses only (CLAUDE.md §9).

const setting = vi.hoisted(() => ({ mode: "open" as PrivatePoolsMode }));
vi.mock("@/lib/env", async (original) => {
  const { env } = await original<typeof import("@/lib/env")>();
  return { env: () => ({ ...env(), PRIVATE_POOLS: setting.mode, PLANS_ENABLED: true }) };
});
beforeEach(() => {
  setting.mode = "open";
});

/** With the plan that the pool came with, which a pool needs to take tracks. */
async function createPool() {
  const made = await createPrivatePool();
  await createSubscription(made.maker.workspaceId, { plan: "pro", status: "active" });
  return made;
}

type Artist = { workspaceId: string; userId: string };
const add = (artist: Artist, poolId: string, trackId: string, statementVersion?: number) =>
  addTrackToPrivatePool({
    ...artist,
    poolId,
    trackId,
    statementVersion: statementVersion ?? STATEMENT_VERSION,
  });
const OK = { ok: true };
const no = (code: string) => ({ ok: false, code });

const placesIn = (poolId: string) =>
  db().select().from(privatePoolTrack).where(eq(privatePoolTrack.poolId, poolId));
const tracksFor = async (userId: string, poolId: string) =>
  (await privatePoolTracks(userId, poolId)).tracks;
const titlesFor = async (userId: string, poolId: string) =>
  (await tracksFor(userId, poolId)).map(({ title }) => title);
const likesIn = (poolId: string) =>
  db().select().from(privatePoolLike).where(eq(privatePoolLike.poolId, poolId));

/** A listen as the beacon stores it. */
async function heard(
  { friend, trackId }: Pick<PrivatePoolMade, "friend" | "trackId">,
  userId: string,
  values: Partial<typeof privatePoolListen.$inferInsert> = {},
) {
  await db()
    .insert(privatePoolListen)
    .values({
      workspaceId: friend.workspaceId,
      trackId,
      userId,
      day: "2027-01-04",
      listenedMs: 60_000,
      played: true,
      depth: 25,
      heardAt: new Date("2027-01-04T20:00:00Z"),
      ...values,
    });
}

type Transaction = Parameters<Parameters<ReturnType<typeof db>["transaction"]>[0]>[0];

/** Runs a change that waits for a lock of ours, which ends with `before` and `meanwhile` committed. */
async function whileHeld<Result>(
  before: (tx: Transaction) => Promise<unknown>,
  change: () => Promise<Result>,
  meanwhile: (tx: Transaction) => Promise<unknown> = async () => undefined,
): Promise<Result> {
  let waiting: Promise<Result> | undefined;
  await db().transaction(async (tx) => {
    await before(tx);
    waiting = change();
    await vi.waitFor(async () => {
      const locks = await db().execute(
        sql`select 1 from pg_stat_activity
            where datname = current_database() and wait_event_type = 'Lock'`,
      );
      expect(locks.rows.length).toBeGreaterThan(0);
    });
    await meanwhile(tx);
  });
  return waiting!;
}

describe("the list and the likes are nothing for anybody when", () => {
  for (const [why, prepare] of Object.entries(GETS_NOTHING)) {
    it(why, async () => {
      const made = await createPrivatePool();
      expect(await titlesFor(made.listenerId, made.pool.id)).toEqual(["Not out yet"]);
      const userId = await prepare(made, setting);
      // The same as for a pool and a track that never were.
      expect(await tracksFor(userId, made.pool.id)).toEqual(await tracksFor(userId, randomUUID()));
      expect(await tracksFor(userId, made.pool.id)).toEqual([]);
      const fresh = await newPrivateTracks(userId);
      expect(fresh.filter(({ poolId }) => poolId === made.pool.id)).toEqual([]);
      expect(await setPrivateLike({ userId, placeId: made.id, liked: true })).toBe(false);
      expect(await setPrivateLike({ userId, placeId: randomUUID(), liked: true })).toBe(false);
      expect(await likesIn(made.pool.id)).toEqual([]);
    });
  }
});

describe("adding a track", () => {
  it("plays it to everybody in the pool, and is done once however often somebody presses", async () => {
    const { pool, maker, friend, listenerId } = await createPool();
    const trackId = await createUploaded(maker.workspaceId, "Slow Tide");
    const press = () => add(maker, pool.id, trackId);
    expect(await Promise.all([press(), press(), press()])).toEqual([OK, OK, OK]);
    expect(await press()).toEqual(OK);
    for (const userId of [maker.userId, friend.userId, listenerId]) {
      expect(await titlesFor(userId, pool.id)).toEqual(["Slow Tide", "Not out yet"]);
    }
    const stored = (await placesIn(pool.id)).filter((place) => place.trackId === trackId);
    expect(stored).toMatchObject([
      {
        workspaceId: maker.workspaceId,
        addedBy: maker.userId,
        statementVersion: STATEMENT_VERSION,
      },
    ]);
  });

  it("counts the last answer about downloads when it is added once more", async () => {
    const { pool, friend } = await createPool();
    const trackId = await createUploaded(friend.workspaceId, "Night Drive");
    const fileAfter = async (downloadFile?: PoolDownloadFile | null) => {
      const input = { ...friend, poolId: pool.id, trackId, statementVersion: STATEMENT_VERSION };
      expect(await addTrackToPrivatePool({ ...input, downloadFile })).toEqual({ ok: true });
      return (await placesOfTrack(friend.workspaceId, trackId))[0]?.downloadFile;
    };
    expect(await fileAfter("upload")).toBe("upload");
    expect(await fileAfter()).toBe("upload");
    // They went back to the form and said "No".
    expect(await fileAfter(null)).toBeNull();
  });

  it("is for somebody in the pool, with a track of their own", async () => {
    const { pool, maker, friend, listenerId } = await createPool();
    const stranger = await createMusician();
    const theirs = await createUploaded(stranger.workspaceId, "Not theirs");
    const friends = await createUploaded(friend.workspaceId, "Second");
    const notAllowed = no("not_allowed");
    // Not in the pool, whether it exists or not.
    expect(await add(stranger, pool.id, theirs)).toEqual(notAllowed);
    expect(await add(stranger, randomUUID(), theirs)).toEqual(notAllowed);
    // In the pool, with the workspace of somebody else.
    for (const userId of [listenerId, maker.userId]) {
      const { workspaceId } = friend;
      expect(await add({ workspaceId, userId }, pool.id, friends)).toEqual(notAllowed);
    }
    // In the pool and their own workspace, with a track that is not in it.
    for (const trackId of [theirs, friends, randomUUID()]) {
      expect(await add(maker, pool.id, trackId)).toEqual(no("not_found"));
    }
    const sample = await createUploaded(maker.workspaceId, "Sample");
    await db().update(track).set({ isSample: true }).where(eq(track.id, sample));
    expect(await add(maker, pool.id, sample)).toEqual(no("not_found"));
    expect(await placesIn(pool.id)).toHaveLength(1);
  });

  it("is for the managers alone when the pool says so", async () => {
    const { pool, maker, friend } = await createPool();
    const change = (isManager: boolean) =>
      setManager({ userId: maker.userId, poolId: pool.id, otherId: friend.userId, isManager });
    await changePrivatePool({
      userId: maker.userId,
      poolId: pool.id,
      name: "Night Crew",
      adders: "managers",
    });
    const trackId = await createUploaded(friend.workspaceId, "Second");
    expect(await add(friend, pool.id, trackId)).toEqual(no("not_allowed"));
    expect(await tracksToAdd(friend.workspaceId, friend.userId, pool.id)).toBeNull();
    await change(true);
    expect(await add(friend, pool.id, trackId)).toEqual(OK);
  });

  it("is not there for somebody who is blocked, left, or has no private pools", async () => {
    const { pool, maker, friend } = await createPool();
    const trackId = await createUploaded(friend.workspaceId, "Second");
    const press = () => add(friend, pool.id, trackId);
    for (const mode of ["off", "testers"] as const) {
      setting.mode = mode;
      expect(await press()).toEqual(no("not_allowed"));
    }
    setting.mode = "open";
    await leavePrivatePool({ userId: friend.userId, poolId: pool.id });
    expect(await press()).toEqual(no("not_allowed"));
    await joinPool(pool, friend.userId);
    await block(maker.userId);
    expect(await press()).toEqual(no("not_allowed"));
    expect(await placesIn(pool.id)).toEqual([]);
  });

  it("needs the statement of today", async () => {
    const { pool, maker } = await createPool();
    const trackId = await createUploaded(maker.workspaceId, "Slow Tide");
    expect(await add(maker, pool.id, trackId, STATEMENT_VERSION - 1)).toEqual(no("statement"));
    expect(await placesIn(pool.id)).toHaveLength(1);
  });

  it("refuses what listeners could not hear, and says why", async () => {
    const { pool, maker } = await createPool();
    const { workspaceId } = maker;
    const uploaded = (title: string) => createUploaded(workspaceId, title);
    const [archived, preparing, failed, removed, fine] = [
      await uploaded("Archived"),
      await createUploaded(workspaceId, "Preparing", null),
      await createUploaded(workspaceId, "Failed", null),
      await uploaded("Removed"),
      await uploaded("Fine"),
    ];
    const noFile = await createTrack(workspaceId, "No file");
    // Somebody else's server sends it, so nobody could be stopped hearing it.
    const linked = await createPlayableTrack(workspaceId, "Linked");
    await setTrackArchived(workspaceId, archived, true);
    await db()
      .update(trackAudio)
      .set({ streamFailedAt: new Date() })
      .where(eq(trackAudio.trackId, failed));
    await removedByAdmin({ workspaceId, trackId: removed });
    const problems = { archived, no_file: noFile, preparing, failed, removed };
    for (const [code, trackId] of Object.entries(problems)) {
      expect(await add(maker, pool.id, trackId)).toEqual(no(code));
    }
    expect(await add(maker, pool.id, linked)).toEqual(no("no_file"));
    expect(await add(maker, pool.id, fine)).toEqual(OK);

    const offered = await tracksToAdd(workspaceId, maker.userId, pool.id);
    expect(offered?.closed).toBeNull();
    expect(new Map(offered?.tracks.map((one) => [one.title, one.problem]))).toEqual(
      new Map([
        ["No file", "no_file"],
        ["Linked", "no_file"],
        ["Preparing", "preparing"],
        ["Failed", "failed"],
        ["Removed", "removed"],
      ]),
    );
  });

  it("refuses the track of an artist whose account is shut out, whoever adds it", async () => {
    const { pool, maker, friend } = await createPool();
    const trackId = await createUploaded(friend.workspaceId, "Second");
    await db()
      .update(workspaceMember)
      .set({ role: "member" })
      .where(eq(workspaceMember.userId, friend.userId));
    const owner = await createListener();
    const { workspaceId } = friend;
    await db().insert(workspaceMember).values({ workspaceId, userId: owner, role: "owner" });
    await block(owner);
    expect(await add(friend, pool.id, trackId)).toEqual(no("blocked"));
    await db().delete(workspaceMember).where(eq(workspaceMember.userId, friend.userId));
    expect(await add(friend, pool.id, trackId)).toEqual(no("not_allowed"));
    expect(maker.workspaceId).not.toBe(workspaceId);
  });

  it("waits for a track that is being archived, and then refuses it", async () => {
    const { pool, maker } = await createPool();
    const trackId = await createUploaded(maker.workspaceId, "Slow Tide");
    const answer = await whileHeld(
      (tx) => tx.update(track).set({ archivedAt: new Date() }).where(eq(track.id, trackId)),
      () => add(maker, pool.id, trackId),
    );
    expect(answer).toEqual(no("archived"));
    expect(await placesIn(pool.id)).toHaveLength(1);
  });
});

describe("the room in a pool", () => {
  it("ends with its plan, and what is in there goes on", async () => {
    const { pool, maker, friend, listenerId, trackId } = await createPool();
    const another = await createUploaded(friend.workspaceId, "Second");
    await db()
      .delete(workspaceSubscription)
      .where(eq(workspaceSubscription.workspaceId, maker.workspaceId));
    expect(await add(friend, pool.id, another)).toEqual(no("rests"));
    expect(await tracksToAdd(friend.workspaceId, friend.userId, pool.id)).toMatchObject({
      closed: "rests",
    });
    // One that is in there is in there.
    expect(await add(friend, pool.id, trackId)).toEqual(OK);
    expect(await titlesFor(listenerId, pool.id)).toEqual(["Not out yet"]);
  });

  it("is for the oldest pools when the plan has fewer", async () => {
    const maker = await createMusician();
    await createSubscription(maker.workspaceId, { plan: "max", status: "active" });
    const make = async (name: string) => {
      const pool = await makePrivatePool({ ...maker, name, adders: "everybody" });
      if (!pool.ok) throw new Error("no pool");
      return pool.poolId;
    };
    const [oldest, newest] = [await make("First"), await make("Second")];
    await db()
      .update(workspaceSubscription)
      .set({ plan: "pro" })
      .where(eq(workspaceSubscription.workspaceId, maker.workspaceId));
    const trackId = await createUploaded(maker.workspaceId, "Slow Tide");
    expect(await add(maker, newest, trackId)).toEqual(no("rests"));
    expect(await add(maker, oldest, trackId)).toEqual(OK);
  });

  it("is for a number of tracks, also when two come at the same moment", async () => {
    const { pool, maker, friend } = await createPool();
    const others = await db()
      .insert(track)
      .values(
        Array.from({ length: PRIVATE_POOL_TRACKS - 2 }, (_, index) => ({
          workspaceId: friend.workspaceId,
          title: `Track ${index}`,
        })),
      )
      .returning({ trackId: track.id });
    await db()
      .insert(privatePoolTrack)
      .values(
        others.map(({ trackId }) => ({
          workspaceId: friend.workspaceId,
          trackId,
          poolId: pool.id,
          addedBy: friend.userId,
          statementVersion: 2,
        })),
      );
    const last = [
      await createUploaded(maker.workspaceId, "One"),
      await createUploaded(maker.workspaceId, "Two"),
    ];
    const answers = await Promise.all(last.map((trackId) => add(maker, pool.id, trackId)));
    expect(answers).toContainEqual(OK);
    expect(answers).toContainEqual(no("full"));
    expect(await placesIn(pool.id)).toHaveLength(PRIVATE_POOL_TRACKS);
    expect(await tracksToAdd(maker.workspaceId, maker.userId, pool.id)).toMatchObject({
      closed: "full",
    });
  });
});

describe("what could go in", () => {
  it("is offered to nobody but an artist in the pool, and only their own tracks", async () => {
    const { pool, maker, friend, listenerId } = await createPool();
    const stranger = await createMusician();
    await createUploaded(stranger.workspaceId, "Not theirs");
    await createUploaded(friend.workspaceId, "Second");
    const offered = (artist: Artist) => tracksToAdd(artist.workspaceId, artist.userId, pool.id);
    expect(await offered(stranger)).toBeNull();
    for (const userId of [listenerId, maker.userId]) {
      expect(await offered({ workspaceId: friend.workspaceId, userId })).toBeNull();
    }
    // Without the one that is in there.
    expect(await offered(friend)).toEqual({
      closed: null,
      tracks: [{ trackId: expect.any(String), title: "Second", version: null, problem: null }],
    });
    expect(await offered(maker)).toEqual({ closed: null, tracks: [] });
    setting.mode = "off";
    expect(await offered(friend)).toBeNull();
  });
});

describe("taking a track out", () => {
  it("is for its artist, whoever made the pool and the managers", async () => {
    const { pool, maker, friend, listenerId } = await createPool();
    const other = await createPool();
    const manager = await createMusician("Kim");
    await joinPool(pool, manager.userId, true);
    const putIn = async (artist: Artist) => {
      const trackId = await createUploaded(artist.workspaceId, "Another");
      expect(await add(artist, pool.id, trackId)).toEqual(OK);
      return (await tracksFor(maker.userId, pool.id))[0]!.placeId;
    };
    const takeOut = (userId: string, placeId: string, poolId = pool.id) =>
      takeTrackOut({ userId, poolId, placeId });
    const ofTheMaker = await putIn(maker);
    for (const userId of [listenerId, friend.userId, other.maker.userId, randomUUID()]) {
      expect(await takeOut(userId, ofTheMaker)).toBe(false);
    }
    // Whoever runs another pool takes nothing out of this one with its id.
    expect(await takeOut(other.maker.userId, ofTheMaker, other.pool.id)).toBe(false);
    expect(await placesIn(pool.id)).toHaveLength(2);

    expect(await takeOut(manager.userId, ofTheMaker)).toBe(true);
    expect(await takeOut(manager.userId, ofTheMaker)).toBe(false);
    expect(await takeOut(friend.userId, await putIn(friend))).toBe(true);
    expect(await takeOut(maker.userId, await putIn(friend))).toBe(true);
    expect(await titlesFor(listenerId, pool.id)).toEqual(["Not out yet"]);
  });

  it("always works for the artist from the track itself, whatever became of the pool", async () => {
    const { pool, maker, friend, trackId, listenerId } = await createPool();
    const { workspaceId } = friend;
    expect(await placesOfTrack(workspaceId, trackId)).toEqual([
      {
        poolId: pool.id,
        name: "Night Crew",
        people: 3,
        addedAt: expect.any(Date),
        downloadFile: null,
      },
    ]);
    // Another workspace neither reads nor changes it, the one of the pool included.
    expect(await placesOfTrack(maker.workspaceId, trackId)).toEqual([]);
    const out = (ofWorkspace: string) =>
      takeOwnTrackOut({ workspaceId: ofWorkspace, trackId, poolId: pool.id });
    expect(await out(maker.workspaceId)).toBe(false);

    await block(maker.userId);
    await block(friend.userId);
    setting.mode = "off";
    expect(await placesOfTrack(workspaceId, trackId)).toHaveLength(1);
    expect(await out(workspaceId)).toBe(true);
    expect(await out(workspaceId)).toBe(false);
    expect(await placesOfTrack(workspaceId, trackId)).toEqual([]);
    expect(listenerId).not.toBe(friend.userId);
  });

  it("is what archiving does, in every pool, and restoring puts it back in none", async () => {
    const made = await createPool();
    const { friend, trackId } = made;
    const other = await createPool();
    await joinPool(other.pool, friend.userId);
    expect(await add(friend, other.pool.id, trackId)).toEqual(OK);
    await setPrivateLike({ userId: made.listenerId, placeId: made.id, liked: true });

    // Another workspace archives nothing of theirs.
    expect(await setTrackArchived(made.maker.workspaceId, trackId, true)).toBe(false);
    expect(await placesOfTrack(friend.workspaceId, trackId)).toHaveLength(2);

    expect(await setTrackArchived(friend.workspaceId, trackId, true)).toBe(true);
    expect(await placesOfTrack(friend.workspaceId, trackId)).toEqual([]);
    expect(await setTrackArchived(friend.workspaceId, trackId, false)).toBe(true);
    expect(await titlesFor(made.listenerId, made.pool.id)).toEqual([]);
    expect(await titlesFor(other.listenerId, other.pool.id)).toEqual(["Not out yet"]);
  });
});

describe("the list of a pool", () => {
  it("has what a listener sees of a track, and not who added it or where it is", async () => {
    const { pool, friend, trackId, id, listenerId } = await createPrivatePool();
    await db()
      .update(track)
      .set({
        version: "Dub",
        artistDisplay: "Second Name",
        bpm: 128,
        musicalKey: "8A",
        genre: "Deep house",
        artworkUrl: "https://example.com/cover.jpg",
      })
      .where(eq(track.id, trackId));
    await db()
      .update(trackAudio)
      .set({ durationMs: 200_000 })
      .where(eq(trackAudio.trackId, trackId));
    const [audio] = await db().select().from(trackAudio).where(eq(trackAudio.trackId, trackId));
    const seen = {
      placeId: id,
      trackId: null as string | null,
      title: "Not out yet",
      version: "Dub",
      artist: "Second Name",
      bpm: 128,
      musicalKey: "8A",
      genre: "Deep house",
      durationMs: 200_000,
      hasArtwork: true,
      sound: uploadVersion(audio!.id),
      peaks: null,
      isYours: false,
      isNew: true,
      // Not under another name.
      takesMessages: false,
      download: null,
      likedByYou: false,
      likedBy: [],
      listeners: null,
    };
    expect(await tracksFor(listenerId, pool.id)).toEqual([seen]);
    expect(await tracksFor(friend.userId, pool.id)).toEqual([
      { ...seen, trackId, isYours: true, isNew: false, listeners: 0 },
    ]);
  });

  it("comes with the waveforms, a small one for each track", async () => {
    const { pool, listenerId, trackId } = await createPrivatePool();
    const peaks = Array.from({ length: audioLimits.peaks }, (_, index) => index % 2);
    await db().update(trackAudio).set({ peaks }).where(eq(trackAudio.trackId, trackId));
    const [only] = await tracksFor(listenerId, pool.id);
    expect(only?.peaks).toEqual(compactPeaks(peaks));
  });

  it("is one page of a long list, and the nearest one that exists", async () => {
    const { pool, friend, listenerId } = await createPool();
    for (let more = 0; more < PRIVATE_TRACKS_ON_A_PAGE; more += 1) {
      await add(friend, pool.id, await createUploaded(friend.workspaceId, `Track ${more}`));
    }
    const first = await privatePoolTracks(listenerId, pool.id);
    expect(first.window).toMatchObject({ page: 1, pageCount: 2, total: 51 });
    expect(first.tracks).toHaveLength(PRIVATE_TRACKS_ON_A_PAGE);
    for (const page of [2, 9]) {
      const last = await privatePoolTracks(listenerId, pool.id, page);
      expect(last.tracks.map(({ title }) => title)).toEqual(["Not out yet"]);
    }
  });

  it("calls an artist without a name on the track what their profile does", async () => {
    const { pool, listenerId } = await createPrivatePool();
    const [only] = await tracksFor(listenerId, pool.id);
    expect(only).toMatchObject({ artist: "Nova Lights", hasArtwork: false, genre: null });
  });

  it("tells the artist alone how many people heard it", async () => {
    const made = await createPrivatePool();
    const { pool, maker, friend, listenerId } = made;
    await heard(made, listenerId);
    await heard(made, listenerId, { day: "2027-01-05" });
    await heard(made, maker.userId, { played: false, heardAt: null });
    const numberFor = async (userId: string) => (await tracksFor(userId, pool.id))[0]?.listeners;
    expect(await numberFor(friend.userId)).toBe(1);
    expect(await numberFor(maker.userId)).toBeNull();
    expect(await numberFor(listenerId)).toBeNull();
  });
});

describe("what is new", () => {
  const newFor = async (userId: string, poolId: string) =>
    (await tracksFor(userId, poolId)).filter(({ isNew }) => isNew).map(({ title }) => title);

  it("is every track of others that came in since somebody had the pool in front of them", async () => {
    const { pool, maker, friend, listenerId, id } = await createPool();
    expect(await newPrivateTracks(listenerId)).toEqual([
      { poolId: pool.id, addedAt: expect.any(Date) },
    ]);
    expect(await newFor(listenerId, pool.id)).toEqual(["Not out yet"]);
    // Nobody is told of a track of their own.
    expect(await newPrivateTracks(friend.userId)).toEqual([]);

    await markPrivateTracksSeen({ userId: listenerId, poolId: pool.id, newestId: id });
    expect(await newPrivateTracks(listenerId)).toEqual([]);
    expect(await newFor(listenerId, pool.id)).toEqual([]);
    // Only for the person who looked.
    expect(await newFor(maker.userId, pool.id)).toEqual(["Not out yet"]);

    await add(maker, pool.id, await createUploaded(maker.workspaceId, "Later"));
    expect(await newFor(listenerId, pool.id)).toEqual(["Later"]);
  });

  it("keeps a track new that came in after the list on the page", async () => {
    const { pool, maker, listenerId, id } = await createPool();
    const later = await createUploaded(maker.workspaceId, "Later");
    await add(maker, pool.id, later);
    await markPrivateTracksSeen({ userId: listenerId, poolId: pool.id, newestId: id });
    expect(await newFor(listenerId, pool.id)).toEqual(["Later"]);
    // An older page in another tab, and a track that is not in this pool, change nothing.
    const [place] = await db()
      .select({ id: privatePoolTrack.id })
      .from(privatePoolTrack)
      .where(eq(privatePoolTrack.trackId, later));
    for (const newestId of [place!.id, id, randomUUID()]) {
      await markPrivateTracksSeen({ userId: listenerId, poolId: pool.id, newestId });
      expect(await newPrivateTracks(listenerId)).toEqual([]);
    }
    const other = await createPrivatePool();
    await markPrivateTracksSeen({ userId: listenerId, poolId: pool.id, newestId: other.id });
    expect(await newPrivateTracks(other.listenerId)).toHaveLength(1);
  });

  it("is also a track that waited while another one went in and was seen", async () => {
    const { pool, maker, friend, listenerId } = await createPool();
    const [waits, first] = await Promise.all(
      ["Waits", "First"].map((title) => createUploaded(maker.workspaceId, title)),
    );
    let newestId = "";
    const added = await whileHeld(
      (tx) =>
        tx
          .select({ id: privatePool.id })
          .from(privatePool)
          .where(eq(privatePool.id, pool.id))
          .for("no key update"),
      () => add(maker, pool.id, waits!),
      async (tx) => {
        const [place] = await tx
          .insert(privatePoolTrack)
          .values({
            workspaceId: maker.workspaceId,
            trackId: first!,
            poolId: pool.id,
            addedBy: maker.userId,
            statementVersion: STATEMENT_VERSION,
            addedAt: sql`clock_timestamp()`,
          })
          .returning({ id: privatePoolTrack.id });
        newestId = place!.id;
      },
    );
    expect(added).toEqual(OK);
    for (const userId of [listenerId, friend.userId]) {
      await markPrivateTracksSeen({ userId, poolId: pool.id, newestId });
      expect(await newFor(userId, pool.id)).toEqual(["Waits"]);
    }
  });

  it("begins when somebody joins, and a track that is taken out is not news", async () => {
    const { pool, maker, friend, id } = await createPool();
    const late = await createListener();
    await joinPool(pool, late);
    expect(await newPrivateTracks(late)).toEqual([]);
    expect(await newPrivateTracks(maker.userId)).toHaveLength(1);
    await takeTrackOut({ userId: friend.userId, poolId: pool.id, placeId: id });
    expect(await newPrivateTracks(maker.userId)).toEqual([]);
  });
});

describe("a like", () => {
  it("shows who it is from, once, and can be taken back", async () => {
    const { pool, maker, friend, listenerId, id } = await createPrivatePool();
    const press = (userId: string, liked: boolean) =>
      setPrivateLike({ userId, placeId: id, liked });
    expect(await Promise.all([press(listenerId, true), press(listenerId, true)])).toEqual([
      true,
      true,
    ]);
    expect(await press(maker.userId, true)).toBe(true);
    const seenBy = async (userId: string) => (await tracksFor(userId, pool.id))[0];
    expect(await seenBy(listenerId)).toMatchObject({ likedByYou: true, likedBy: ["Nova"] });
    expect(await seenBy(friend.userId)).toMatchObject({
      likedByYou: false,
      likedBy: ["Mara", "Nova"],
    });
    expect(await press(maker.userId, false)).toBe(true);
    expect(await press(maker.userId, false)).toBe(true);
    expect(await seenBy(maker.userId)).toMatchObject({ likedByYou: false, likedBy: ["Mara"] });
  });

  it("is not for a track of one's own", async () => {
    const { pool, friend, id } = await createPrivatePool();
    expect(await setPrivateLike({ userId: friend.userId, placeId: id, liked: true })).toBe(false);
    expect(await likesIn(pool.id)).toEqual([]);
  });

  it("stays in its pool, and goes with the person's place and with the track's", async () => {
    const made = await createPool();
    const { pool, maker, friend, listenerId, trackId, id } = made;
    const other = await createPool();
    for (const userId of [friend.userId, listenerId]) await joinPool(other.pool, userId);
    await add(friend, other.pool.id, trackId);
    await setPrivateLike({ userId: listenerId, placeId: id, liked: true });
    await setPrivateLike({ userId: maker.userId, placeId: id, liked: true });
    const inTheOther = (await tracksFor(listenerId, other.pool.id)).find(
      (one) => one.likedByYou || one.likedBy.length > 0,
    );
    expect(inTheOther).toBeUndefined();

    await leavePrivatePool({ userId: listenerId, poolId: pool.id });
    expect((await tracksFor(maker.userId, pool.id))[0]).toMatchObject({
      likedByYou: true,
      likedBy: [],
    });
    await takeTrackOut({ userId: maker.userId, poolId: pool.id, placeId: id });
    expect(await likesIn(pool.id)).toEqual([]);
  });

  it("is refused when the track goes at that very moment", async () => {
    const { listenerId, id } = await createPrivatePool();
    const answer = await whileHeld(
      (tx) => tx.delete(privatePoolTrack).where(eq(privatePoolTrack.id, id)),
      () => setPrivateLike({ userId: listenerId, placeId: id, liked: true }),
    );
    expect(answer).toBe(false);
  });
});

describe("who listened", () => {
  it("is read by the artist alone: how far, how long in all and when, the latest first", async () => {
    const made = await createPrivatePool();
    const { maker, friend, listenerId, trackId } = made;
    await heard(made, listenerId, { depth: 75, listenedMs: 150_000 });
    await heard(made, listenerId, {
      day: "2027-01-05",
      depth: 25,
      listenedMs: 50_000,
      heardAt: new Date("2027-01-05T21:00:00Z"),
    });
    await heard(made, maker.userId, { heardAt: new Date("2027-01-04T22:00:00Z") });
    const silent = await createListener();
    await heard(made, silent, { played: false, heardAt: null, bytesServed: 9_000_000 });
    expect(await listenersOfPrivateTrack(friend.workspaceId, trackId)).toEqual([
      {
        name: "Mara",
        work: "dj",
        depth: 75,
        listenedMs: 200_000,
        lastHeardAt: new Date("2027-01-05T21:00:00Z"),
      },
      {
        name: "Nova",
        work: "producer",
        depth: 25,
        listenedMs: 60_000,
        lastHeardAt: new Date("2027-01-04T22:00:00Z"),
      },
    ]);
    // Not by whoever made the pool, and not by another artist.
    expect(await listenersOfPrivateTrack(maker.workspaceId, trackId)).toEqual([]);
    expect(await listenersOfPrivateTrack((await createArtist()).workspaceId, trackId)).toEqual([]);
  });

  it("stays when somebody leaves or is taken out, and when the track is, until they delete themselves", async () => {
    const made = await createPrivatePool();
    const { pool, maker, friend, listenerId, trackId, id } = made;
    const other = await createListener();
    await joinPool(pool, other);
    for (const userId of [listenerId, other]) await heard(made, userId);
    await leavePrivatePool({ userId: listenerId, poolId: pool.id });
    await takeOutOfPrivatePool({ userId: maker.userId, poolId: pool.id, otherId: other });
    await takeTrackOut({ userId: maker.userId, poolId: pool.id, placeId: id });
    const names = async () =>
      (await listenersOfPrivateTrack(friend.workspaceId, trackId)).map(({ name }) => name);
    expect(await names()).toEqual(["Mara", "Mara"]);
    await db().delete(listenerProfile).where(eq(listenerProfile.userId, other));
    expect(await names()).toEqual(["Mara"]);
  });
});
