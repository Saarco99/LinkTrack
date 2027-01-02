import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createSubscription } from "@tests/integration/fixtures";
import { createListener } from "@tests/integration/pool";
import {
  createMusician,
  createPrivatePool,
  joinPool,
  type PrivatePoolMade,
} from "@tests/integration/private-pools";
import { db } from "@/server/db/client";
import { privatePoolInvite, privatePoolListen, track } from "@/server/db/schema";
import { STATEMENT_VERSION } from "@/server/domain/pool";
import type { PrivatePoolsMode } from "@/server/domain/private-pool";
import { setTrackArchived } from "@/server/repositories/tracks";
import { listenerData } from "./listeners";
import { addTrackToPrivatePool, setPrivateLike, takeTrackOut } from "./private-pool-tracks";
import { inviteToPrivatePool, leavePrivatePool, takeOutOfPrivatePool } from "./private-pools";

// Fictional people and example.com addresses only (CLAUDE.md §9).

const setting = vi.hoisted(() => ({ mode: "open" as PrivatePoolsMode }));
vi.mock("@/lib/env", async (original) => {
  const { env } = await original<typeof import("@/lib/env")>();
  return { env: () => ({ ...env(), PRIVATE_POOLS: setting.mode, PLANS_ENABLED: true }) };
});
beforeEach(() => {
  setting.mode = "open";
});

const dataOf = async (userId: string) => (await listenerData(userId))?.privatePools;

/** The listener played the track and likes it. */
async function createHeard() {
  const made = await createPrivatePool();
  const { friend, trackId, listenerId, id } = made;
  await db()
    .insert(privatePoolListen)
    .values({
      workspaceId: friend.workspaceId,
      trackId,
      userId: listenerId,
      day: "2027-01-04",
      bytesServed: 9_000_000,
      listenedMs: 150_000,
      played: true,
      depth: 75,
      heardAt: new Date("2027-01-04T20:00:00Z"),
    });
  await setPrivateLike({ userId: listenerId, placeId: id, liked: true });
  return made;
}

describe("what somebody did in private pools", () => {
  it("is in their data, with the titles of what they can hear now", async () => {
    const made = await createHeard();
    expect(await dataOf(made.listenerId)).toEqual({
      pools: [
        {
          name: "Night Crew",
          role: "member",
          joinedAt: expect.any(Date),
          newTracksCountedFrom: expect.any(Date),
        },
      ],
      heard: [
        {
          day: "2027-01-04",
          heardPercent: 75,
          track: "Not out yet",
          artist: "Nova Lights",
          listenedMs: 150_000,
          countedAsPlay: true,
          lastHeardAt: new Date("2027-01-04T20:00:00Z"),
          bytesReceived: 9_000_000,
        },
      ],
      liked: [{ track: "Not out yet", artist: "Nova Lights", likedAt: expect.any(Date) }],
      downloaded: [],
      openInvitations: [],
    });
    // Somebody else of the pool has none of it.
    expect(await dataOf(made.maker.userId)).toMatchObject({
      pools: [{ role: "maker" }],
      heard: [],
      liked: [],
    });
  });

  const ends: Record<string, (made: PrivatePoolMade) => Promise<unknown>> = {
    "they left": ({ pool, listenerId }) =>
      leavePrivatePool({ userId: listenerId, poolId: pool.id }),
    "they were taken out": ({ maker, pool, listenerId }) =>
      takeOutOfPrivatePool({ userId: maker.userId, poolId: pool.id, otherId: listenerId }),
    "the track was taken out": ({ maker, pool, id }) =>
      takeTrackOut({ userId: maker.userId, poolId: pool.id, placeId: id }),
    "the track is archived": ({ friend, trackId }) =>
      setTrackArchived(friend.workspaceId, trackId, true),
    "private pools are off": async () => {
      setting.mode = "off";
    },
  };
  for (const [why, end] of Object.entries(ends)) {
    it(`says no title and no artist any more once ${why}`, async () => {
      const made = await createHeard();
      await end(made);
      await db()
        .update(track)
        .set({ title: "Nobody knows yet", artistDisplay: "Second Name" })
        .where(eq(track.id, made.trackId));
      const data = await dataOf(made.listenerId);
      expect(data?.heard).toEqual([{ day: "2027-01-04", heardPercent: 75 }]);
      for (const like of data!.liked) expect(like).toEqual({ likedAt: expect.any(Date) });
      const told = JSON.stringify(await listenerData(made.listenerId));
      for (const secret of ["Not out yet", "Nobody knows yet", "Second Name", "Nova Lights"]) {
        expect(told).not.toContain(secret);
      }
      for (const id of [made.trackId, made.id, made.pool.id]) expect(told).not.toContain(id);
    });
  }

  it("has the title again when they can hear it in another pool", async () => {
    const made = await createHeard();
    const { friend, listenerId, trackId, pool } = made;
    const other = await createPrivatePool();
    await createSubscription(other.maker.workspaceId, { plan: "pro", status: "active" });
    for (const userId of [friend.userId, listenerId]) await joinPool(other.pool, userId);
    await addTrackToPrivatePool({
      ...friend,
      poolId: other.pool.id,
      trackId,
      statementVersion: STATEMENT_VERSION,
    });
    await leavePrivatePool({ userId: listenerId, poolId: pool.id });
    expect((await dataOf(listenerId))?.heard).toMatchObject([{ track: "Not out yet" }]);
  });
});

it("has the open invitations somebody made, and nothing that opens one", async () => {
  const { pool, maker } = await createPrivatePool();
  await createSubscription(maker.workspaceId, { plan: "pro", status: "active" });
  const manager = await createMusician("Kim");
  await joinPool(pool, manager.userId, true);
  const invite = async (userId: string, forWhom: string) => {
    const made = await inviteToPrivatePool({ userId, poolId: pool.id, forWhom });
    if (!made.ok) throw new Error("no link");
    return made.token;
  };
  const token = await invite(maker.userId, "Tom");
  await invite(manager.userId, "Somebody else");
  await invite(maker.userId, "Over");
  await db()
    .update(privatePoolInvite)
    .set({ expiresAt: new Date(Date.now() - 1000) })
    .where(eq(privatePoolInvite.forWhom, "Over"));
  const data = await dataOf(maker.userId);
  expect(data?.openInvitations).toEqual([
    {
      pool: "Night Crew",
      forWhom: "Tom",
      createdAt: expect.any(Date),
      worksUntil: expect.any(Date),
    },
  ]);
  const [stored] = await db()
    .select()
    .from(privatePoolInvite)
    .where(eq(privatePoolInvite.forWhom, "Tom"));
  const told = JSON.stringify(data);
  expect(told).not.toContain(token);
  expect(told).not.toContain(stored!.tokenHash);
  expect(await dataOf(await createListener())).toEqual({
    pools: [],
    heard: [],
    liked: [],
    downloaded: [],
    openInvitations: [],
  });
});
