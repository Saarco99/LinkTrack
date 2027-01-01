import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createArtist, createListener, createUploaded, inTheFeed } from "@tests/integration/pool";
import { db } from "@/server/db/client";
import {
  listenerProfile,
  poolBlock,
  poolEntry,
  poolTester,
  privatePool,
  privatePoolMember,
  privatePoolTrack,
  track,
  trackAudio,
  user,
  workspace,
  workspaceMember,
} from "@/server/db/schema";
import type { PrivatePoolsMode } from "@/server/domain/private-pool";
import type { TestedFeature } from "@/server/domain/testing";
import { openEntry } from "@/server/services/pool";
import { saveListenerProfile } from "@/server/services/listeners";
import {
  findPrivatePool,
  findPrivateTrack,
  listPrivatePools,
  listPrivateTracks,
} from "./private-pool-access";

// Fictional people and example.com addresses only (CLAUDE.md §9).

const setting = vi.hoisted(() => ({ mode: "open" as PrivatePoolsMode }));
vi.mock("@/lib/env", async (original) => {
  const { env } = await original<typeof import("@/lib/env")>();
  return { env: () => ({ ...env(), PRIVATE_POOLS: setting.mode }) };
});
beforeEach(() => {
  setting.mode = "open";
});

/** An artist who listens as well, which everybody in a private pool does. */
async function createMusician() {
  const artist = await createArtist();
  await saveListenerProfile(artist.userId, { publicName: "Nova", role: "producer", genres: [] });
  return artist;
}

const join = (pool: { id: string; workspaceId: string }, userId: string, isManager = false) =>
  db()
    .insert(privatePoolMember)
    .values({ poolId: pool.id, workspaceId: pool.workspaceId, userId, isManager });

/** A pool of its maker, with a friend in it who added one track and a person who only listens. */
async function createPool() {
  const [maker, friend, listenerId] = await Promise.all([
    createMusician(),
    createMusician(),
    createListener(),
  ]);
  const [pool] = await db()
    .insert(privatePool)
    .values({ workspaceId: maker.workspaceId, makerId: maker.userId, name: "Night Crew" })
    .returning();
  for (const userId of [maker.userId, friend.userId, listenerId]) await join(pool!, userId);
  const trackId = await createUploaded(friend.workspaceId, "Not out yet");
  const [added] = await db()
    .insert(privatePoolTrack)
    .values({
      workspaceId: friend.workspaceId,
      trackId,
      poolId: pool!.id,
      addedBy: friend.userId,
      statementVersion: 2,
    })
    .returning({ id: privatePoolTrack.id });
  return { pool: pool!, maker, friend, listenerId, trackId, id: added!.id };
}
type Made = Awaited<ReturnType<typeof createPool>>;

/** Everything the one rule hands out about a pool and its track. */
async function whatIsSeenBy(userId: string, { pool, id }: Made) {
  const [found, pools, one, tracks] = await Promise.all([
    findPrivatePool(userId, pool.id),
    listPrivatePools(userId),
    findPrivateTrack(userId, id),
    listPrivateTracks(userId, pool.id),
  ]);
  return {
    pool: found !== null,
    listed: pools.some((other) => other.id === pool.id),
    track: one !== null,
    tracks: tracks.length,
  };
}
const NOTHING = { pool: false, listed: false, track: false, tracks: 0 };
const ALL = { pool: true, listed: true, track: true, tracks: 1 };
/** The pool is there for them, and the track is not. */
const NO_TRACK = { pool: true, listed: true, track: false, tracks: 0 };

const takeOut = (made: Made, userId: string) =>
  db()
    .delete(privatePoolMember)
    .where(eq(privatePoolMember.userId, userId))
    .then(() => made);
/** Puts the account on the list of testers, for this and nothing else. */
async function tries(userId: string, feature: TestedFeature) {
  const [account] = await db().select({ email: user.email }).from(user).where(eq(user.id, userId));
  await db()
    .insert(poolTester)
    .values({ email: account!.email, features: [feature] })
    .onConflictDoUpdate({ target: poolTester.email, set: { features: [feature] } });
}
const suspend = (userId: string) =>
  db().update(user).set({ suspendedAt: new Date() }).where(eq(user.id, userId));
const block = (userId: string) => db().insert(poolBlock).values({ userId, reason: "Not theirs" });

describe("somebody who is not in a private pool", () => {
  it("gets nothing of it, whoever they are", async () => {
    const made = await createPool();
    const stranger = await createListener();
    const artist = await createMusician();
    const admin = await createListener();
    await db().update(user).set({ platformRole: "admin" }).where(eq(user.id, admin));
    for (const userId of [stranger, artist.userId, admin, randomUUID()]) {
      expect(await whatIsSeenBy(userId, made)).toEqual(NOTHING);
    }
  });

  it("gets nothing of it with a place in another one", async () => {
    const [made, other] = await Promise.all([createPool(), createPool()]);
    expect(await whatIsSeenBy(other.listenerId, made)).toEqual(NOTHING);
    expect(await whatIsSeenBy(other.maker.userId, made)).toEqual(NOTHING);
  });

  it("gets nothing of it any more once they are out", async () => {
    const made = await createPool();
    expect(await whatIsSeenBy(made.listenerId, made)).toEqual(ALL);
    await takeOut(made, made.listenerId);
    expect(await whatIsSeenBy(made.listenerId, made)).toEqual(NOTHING);
    expect(await whatIsSeenBy(made.maker.userId, made)).toEqual(ALL);
  });
});

describe("somebody in a private pool", () => {
  it("hears it with the file that listening pages have, and not the WAV", async () => {
    const made = await createPool();
    for (const userId of [made.maker.userId, made.friend.userId, made.listenerId]) {
      expect(await whatIsSeenBy(userId, made)).toEqual(ALL);
    }
    const [audio] = await db()
      .select({ streamKey: trackAudio.streamKey })
      .from(trackAudio)
      .where(eq(trackAudio.trackId, made.trackId));
    const found = await findPrivateTrack(made.listenerId, made.id);
    expect(found).toMatchObject({ id: made.id, poolId: made.pool.id, title: "Not out yet" });
    expect(found?.fileKey).toBe(audio?.streamKey);
  });

  it("reads which part they have in it", async () => {
    const made = await createPool();
    await db()
      .update(privatePoolMember)
      .set({ isManager: true })
      .where(eq(privatePoolMember.userId, made.friend.userId));
    const roleOf = async (userId: string) => (await findPrivatePool(userId, made.pool.id))?.role;
    expect(await roleOf(made.maker.userId)).toBe("maker");
    expect(await roleOf(made.friend.userId)).toBe("manager");
    expect(await roleOf(made.listenerId)).toBe("member");
  });
});

describe("the setting", () => {
  it("closes every private pool at once, and deletes nothing", async () => {
    const made = await createPool();
    setting.mode = "off";
    expect(await whatIsSeenBy(made.listenerId, made)).toEqual(NOTHING);
    expect(await whatIsSeenBy(made.maker.userId, made)).toEqual(NOTHING);
    setting.mode = "open";
    expect(await whatIsSeenBy(made.listenerId, made)).toEqual(ALL);
  });

  it("has them for testers alone, and only with a confirmed address", async () => {
    const made = await createPool();
    setting.mode = "testers";
    await tries(made.maker.userId, "privatePools");
    await tries(made.friend.userId, "privatePools");
    expect(await whatIsSeenBy(made.listenerId, made)).toEqual(NOTHING);
    await tries(made.listenerId, "pool");
    expect(await whatIsSeenBy(made.listenerId, made)).toEqual(NOTHING);
    await tries(made.listenerId, "privatePools");
    expect(await whatIsSeenBy(made.listenerId, made)).toEqual(ALL);
    await db().update(user).set({ emailVerified: false }).where(eq(user.id, made.listenerId));
    expect(await whatIsSeenBy(made.listenerId, made)).toEqual(NOTHING);
  });

  it("silences the music of somebody who is a tester no more, who could not take it out", async () => {
    const made = await createPool();
    setting.mode = "testers";
    for (const userId of [made.maker.userId, made.friend.userId, made.listenerId]) {
      await tries(userId, "privatePools");
    }
    expect(await whatIsSeenBy(made.listenerId, made)).toEqual(ALL);
    await tries(made.friend.userId, "pool");
    expect(await whatIsSeenBy(made.listenerId, made)).toEqual(NO_TRACK);
    await tries(made.friend.userId, "privatePools");
    await tries(made.maker.userId, "pool");
    expect(await whatIsSeenBy(made.listenerId, made)).toEqual(NOTHING);
  });

  it("has them for a platform admin who is on no list, with a confirmed address", async () => {
    const made = await createPool();
    setting.mode = "testers";
    for (const userId of [made.maker.userId, made.friend.userId, made.listenerId]) {
      await db().update(user).set({ platformRole: "admin" }).where(eq(user.id, userId));
    }
    expect(await whatIsSeenBy(made.listenerId, made)).toEqual(ALL);
    await db().update(user).set({ emailVerified: false }).where(eq(user.id, made.listenerId));
    expect(await whatIsSeenBy(made.listenerId, made)).toEqual(NOTHING);
  });

  it("asks for a confirmed address when everybody has them, too", async () => {
    const made = await createPool();
    await db().update(user).set({ emailVerified: false }).where(eq(user.id, made.listenerId));
    expect(await whatIsSeenBy(made.listenerId, made)).toEqual(NOTHING);
  });
});

describe("an account that an admin shut out", () => {
  for (const [how, shutOut] of [
    ["suspended", suspend],
    ["blocked", block],
  ] as const) {
    it(`hears nothing when it is ${how}`, async () => {
      const made = await createPool();
      await shutOut(made.listenerId);
      expect(await whatIsSeenBy(made.listenerId, made)).toEqual(NOTHING);
    });

    it(`closes the pools it made for everybody when it is ${how}`, async () => {
      const made = await createPool();
      await shutOut(made.maker.userId);
      expect(await whatIsSeenBy(made.listenerId, made)).toEqual(NOTHING);
    });

    it(`takes the tracks it added out of reach when it is ${how}`, async () => {
      const made = await createPool();
      await shutOut(made.friend.userId);
      expect(await whatIsSeenBy(made.listenerId, made)).toEqual(NO_TRACK);
    });
  }
});

describe("a track", () => {
  it("goes out with the person who added it", async () => {
    const made = await createPool();
    await takeOut(made, made.friend.userId);
    expect(await whatIsSeenBy(made.listenerId, made)).toEqual(NO_TRACK);
    expect(
      await db().select().from(privatePoolTrack).where(eq(privatePoolTrack.id, made.id)),
    ).toEqual([]);
    // Theirs as before.
    expect(await db().select().from(track).where(eq(track.id, made.trackId))).toHaveLength(1);
  });

  it("is silent once whoever added it does not belong to its artist any more", async () => {
    const made = await createPool();
    await db().delete(workspaceMember).where(eq(workspaceMember.userId, made.friend.userId));
    expect(await whatIsSeenBy(made.listenerId, made)).toEqual(NO_TRACK);
  });

  it("is silent when its artist's account is shut out and somebody else of them added it", async () => {
    const made = await createPool();
    const { workspaceId, userId } = made.friend;
    await db()
      .update(workspaceMember)
      .set({ role: "member" })
      .where(eq(workspaceMember.userId, userId));
    const owner = await createListener();
    await db().insert(workspaceMember).values({ workspaceId, userId: owner, role: "owner" });
    expect(await whatIsSeenBy(made.listenerId, made)).toEqual(ALL);
    await block(owner);
    expect(await whatIsSeenBy(made.listenerId, made)).toEqual(NO_TRACK);
  });

  it("is silent while it is archived or has nothing that may be played", async () => {
    const made = await createPool();
    await db().update(track).set({ archivedAt: new Date() }).where(eq(track.id, made.trackId));
    expect(await whatIsSeenBy(made.listenerId, made)).toEqual(NO_TRACK);
    await db().update(track).set({ archivedAt: null }).where(eq(track.id, made.trackId));
    // A WAV whose lighter copy is not made yet: the original is never sent instead.
    await db()
      .update(trackAudio)
      .set({ streamKey: null, streamSizeBytes: null })
      .where(eq(trackAudio.trackId, made.trackId));
    expect(await whatIsSeenBy(made.listenerId, made)).toEqual(NO_TRACK);
    await db().delete(trackAudio).where(eq(trackAudio.trackId, made.trackId));
    expect(await whatIsSeenBy(made.listenerId, made)).toEqual(NO_TRACK);
  });

  it("is silent when an admin took it out of the pool for everybody", async () => {
    const made = await createPool();
    const [stay] = await db()
      .insert(poolEntry)
      .values({
        workspaceId: made.friend.workspaceId,
        trackId: made.trackId,
        title: "Not out yet",
        genres: ["techno"],
        endsAt: new Date(Date.now() + 86_400_000),
      })
      .returning({ id: poolEntry.id });
    expect(await whatIsSeenBy(made.listenerId, made)).toEqual(ALL);
    await db()
      .update(poolEntry)
      .set({ removedAt: new Date(), removedReason: "It is somebody else's music" })
      .where(eq(poolEntry.id, stay!.id));
    expect(await whatIsSeenBy(made.listenerId, made)).toEqual(NO_TRACK);
  });

  it("is never in the pool for everybody", async () => {
    const made = await createPool();
    expect(await openEntry(made.id)).toBeNull();
    const feed = await inTheFeed();
    expect(feed.map((entry) => entry.title)).not.toContain("Not out yet");
  });

  it("can be only one of its workspace, added by somebody in the pool", async () => {
    const made = await createPool();
    const stranger = await createMusician();
    const theirs = await createUploaded(stranger.workspaceId, "Not theirs");
    const add = (values: { workspaceId: string; trackId: string; addedBy: string }) =>
      db()
        .insert(privatePoolTrack)
        .values({ ...values, poolId: made.pool.id, statementVersion: 2 });
    await expect(
      add({ workspaceId: stranger.workspaceId, trackId: theirs, addedBy: stranger.userId }),
    ).rejects.toThrow();
    await expect(
      add({
        workspaceId: made.friend.workspaceId,
        trackId: theirs,
        addedBy: made.friend.userId,
      }),
    ).rejects.toThrow();
    // The database takes somebody else's track with the name of a person who is in. The rule does not.
    await add({
      workspaceId: stranger.workspaceId,
      trackId: theirs,
      addedBy: made.friend.userId,
    });
    expect((await listPrivateTracks(made.listenerId, made.pool.id)).map(({ id }) => id)).toEqual([
      made.id,
    ]);
  });
});

describe("a pool", () => {
  it("is gone for everybody when it closes, and the music stays with its artists", async () => {
    const made = await createPool();
    await db().delete(privatePool).where(eq(privatePool.id, made.pool.id));
    expect(await whatIsSeenBy(made.listenerId, made)).toEqual(NOTHING);
    expect(await db().select().from(track).where(eq(track.id, made.trackId))).toHaveLength(1);
  });

  it("goes with the workspace it came with, and only the places in it go", async () => {
    const made = await createPool();
    await db().delete(workspace).where(eq(workspace.id, made.pool.workspaceId));
    expect(
      await db().select().from(privatePoolTrack).where(eq(privatePoolTrack.id, made.id)),
    ).toEqual([]);
    expect(await db().select().from(track).where(eq(track.id, made.trackId))).toHaveLength(1);
  });

  it("closes when whoever made it has no listener side any more", async () => {
    const made = await createPool();
    await db().delete(listenerProfile).where(eq(listenerProfile.userId, made.maker.userId));
    expect(await db().select().from(privatePool).where(eq(privatePool.id, made.pool.id))).toEqual(
      [],
    );
  });
});
