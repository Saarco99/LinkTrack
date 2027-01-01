import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { db } from "@/server/db/client";
import {
  poolBlock,
  poolEntry,
  poolTester,
  privatePool,
  privatePoolMember,
  privatePoolTrack,
  user,
} from "@/server/db/schema";
import type { PrivatePoolsMode } from "@/server/domain/private-pool";
import type { TestedFeature } from "@/server/domain/testing";
import { setTrackArchived } from "@/server/repositories/tracks";
import { saveListenerProfile } from "@/server/services/listeners";
import { takeTrackOut } from "@/server/services/private-pool-tracks";
import {
  closePrivatePool,
  leavePrivatePool,
  takeOutOfPrivatePool,
} from "@/server/services/private-pools";
import { createArtist, createListener, createUploaded, POOL_FILE } from "./pool";

/** An artist who listens as well, which everybody in a private pool does. */
export async function createMusician(publicName = "Nova") {
  const artist = await createArtist();
  await saveListenerProfile(artist.userId, { publicName, role: "producer", genres: [] });
  return artist;
}

export const joinPool = (
  pool: { id: string; workspaceId: string },
  userId: string,
  isManager = false,
) =>
  db()
    .insert(privatePoolMember)
    .values({ poolId: pool.id, workspaceId: pool.workspaceId, userId, isManager });

/** A pool of its maker, with a friend in it who added one track and a person who only listens. */
export async function createPrivatePool(file: Buffer = POOL_FILE) {
  const [maker, friend, listenerId] = await Promise.all([
    createMusician(),
    createMusician("Ben"),
    createListener(),
  ]);
  const [pool] = await db()
    .insert(privatePool)
    .values({ workspaceId: maker.workspaceId, makerId: maker.userId, name: "Night Crew" })
    .returning();
  for (const userId of [maker.userId, friend.userId, listenerId]) await joinPool(pool!, userId);
  const trackId = await createUploaded(friend.workspaceId, "Not out yet", file);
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
export type PrivatePoolMade = Awaited<ReturnType<typeof createPrivatePool>>;

/** Puts the account on the list of testers, for this and nothing else. */
export async function tries(userId: string, feature: TestedFeature) {
  const [account] = await db().select({ email: user.email }).from(user).where(eq(user.id, userId));
  await db()
    .insert(poolTester)
    .values({ email: account!.email, features: [feature] })
    .onConflictDoUpdate({ target: poolTester.email, set: { features: [feature] } });
}
export const suspend = (userId: string) =>
  db().update(user).set({ suspendedAt: new Date() }).where(eq(user.id, userId));
export const block = (userId: string) =>
  db().insert(poolBlock).values({ userId, reason: "Not theirs" });

/** An admin took the track out of the pool for everybody, for good. */
export const removedByAdmin = ({
  workspaceId,
  trackId,
}: {
  workspaceId: string;
  trackId: string;
}) =>
  db()
    .insert(poolEntry)
    .values({
      workspaceId,
      trackId,
      title: "Not out yet",
      genres: ["techno"],
      endsAt: new Date(Date.now() + 86_400_000),
      removedAt: new Date(),
      removedReason: "It is somebody else's music",
    });

/**
 * Everybody and everything that must get the answer of a track that never was.
 * Each one prepares it and says who asks. Every way to private music goes
 * through all of them.
 */
export const GETS_NOTHING: Record<
  string,
  (made: PrivatePoolMade, setting: { mode: PrivatePoolsMode }) => Promise<string>
> = {
  "nobody is signed up like that": async () => randomUUID(),
  "they are not in the pool": () => createListener(),
  "they are an artist who is not in the pool": async () => (await createMusician()).userId,
  "they are a platform admin who is not in the pool": async () => {
    const admin = await createListener();
    await db().update(user).set({ platformRole: "admin" }).where(eq(user.id, admin));
    return admin;
  },
  "they are in another pool": async () => (await createPrivatePool()).listenerId,
  "they were taken out": async ({ maker, pool, listenerId }) => {
    await takeOutOfPrivatePool({ userId: maker.userId, poolId: pool.id, otherId: listenerId });
    return listenerId;
  },
  "they left": async ({ pool, listenerId }) => {
    await leavePrivatePool({ userId: listenerId, poolId: pool.id });
    return listenerId;
  },
  "they are blocked by an admin": async ({ listenerId }) => {
    await block(listenerId);
    return listenerId;
  },
  "their account is suspended": async ({ listenerId }) => {
    await suspend(listenerId);
    return listenerId;
  },
  "their address is not confirmed": async ({ listenerId }) => {
    await db().update(user).set({ emailVerified: false }).where(eq(user.id, listenerId));
    return listenerId;
  },
  "only testers have private pools, and they are none": async (made, setting) => {
    setting.mode = "testers";
    await tries(made.maker.userId, "privatePools");
    await tries(made.friend.userId, "privatePools");
    return made.listenerId;
  },
  "private pools are off": async ({ listenerId }, setting) => {
    setting.mode = "off";
    return listenerId;
  },
  "the pool is closed": async ({ maker, pool, listenerId }) => {
    await closePrivatePool({ userId: maker.userId, poolId: pool.id });
    return listenerId;
  },
  "whoever made the pool is blocked": async ({ maker, listenerId }) => {
    await block(maker.userId);
    return listenerId;
  },
  "whoever added the track is blocked": async ({ friend, listenerId }) => {
    await block(friend.userId);
    return listenerId;
  },
  "whoever added the track was taken out": async ({ maker, friend, pool, listenerId }) => {
    await takeOutOfPrivatePool({ userId: maker.userId, poolId: pool.id, otherId: friend.userId });
    return listenerId;
  },
  "the track was taken out": async ({ maker, pool, id, listenerId }) => {
    await takeTrackOut({ userId: maker.userId, poolId: pool.id, placeId: id });
    return listenerId;
  },
  "the track is archived": async ({ friend, trackId, listenerId }) => {
    await setTrackArchived(friend.workspaceId, trackId, true);
    return listenerId;
  },
  "an admin took the track out of the pool for everybody": async (made) => {
    await removedByAdmin({ workspaceId: made.friend.workspaceId, trackId: made.trackId });
    return made.listenerId;
  },
};
