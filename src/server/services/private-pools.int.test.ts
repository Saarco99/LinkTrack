import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createSubscription } from "@tests/integration/fixtures";
import { createArtist, createListener, createUploaded } from "@tests/integration/pool";
import { db } from "@/server/db/client";
import {
  listenerProfile,
  poolBlock,
  privatePool,
  privatePoolInvite,
  privatePoolMember,
  privatePoolTakenOut,
  privatePoolTrack,
  track,
  user,
  workspaceSubscription,
} from "@/server/db/schema";
import type { PrivatePoolsMode } from "@/server/domain/private-pool";
import { findPrivatePool } from "@/server/repositories/private-pool-access";
import { leavePool, saveListenerProfile } from "./listeners";
import {
  changePrivatePool,
  closePrivatePool,
  inviteToPrivatePool,
  joinPrivatePool,
  leavePrivatePool,
  listPeople,
  makePrivatePool,
  myPrivatePools,
  poolsLeftBehind,
  privatePoolDesk,
  readInvitation,
  setManager,
  takeBackInvitation,
  takeOutOfPrivatePool,
  tidyPrivatePools,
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

/** An artist with a listener side, on Pro unless it says something else. */
async function createMaker(plan: "pro" | "max" | null = "pro") {
  const artist = await createArtist();
  await saveListenerProfile(artist.userId, { publicName: "Nova", role: "producer", genres: [] });
  if (plan) await createSubscription(artist.workspaceId, { plan, status: "active" });
  return artist;
}
type Maker = Awaited<ReturnType<typeof createMaker>>;

async function makePool(maker: Maker, name = "Night Crew") {
  const made = await makePrivatePool({ ...maker, name, adders: "everybody" });
  if (!made.ok) throw new Error(`no pool: ${made.code}`);
  return made.poolId;
}

async function linkFrom(userId: string, poolId: string, forWhom: string | null = null) {
  const made = await inviteToPrivatePool({ userId, poolId, forWhom });
  if (!made.ok) throw new Error(`no link: ${made.code}`);
  return made.token;
}

/** Somebody new, who comes in with a link of the maker. */
async function bringIn(maker: Maker, poolId: string, forWhom: string | null = null) {
  const userId = await createListener();
  const joined = await joinPrivatePool({
    userId,
    token: await linkFrom(maker.userId, poolId, forWhom),
  });
  if (!joined.ok) throw new Error("did not get in");
  return userId;
}

const isIn = async (userId: string, poolId: string) =>
  (await findPrivatePool(userId, poolId)) !== null;
const block = (userId: string) => db().insert(poolBlock).values({ userId, reason: "Not theirs" });
const INVALID = { ok: false, code: "invalid" };

describe("making a pool", () => {
  it("comes with Pro and Max, as many as the plan has", async () => {
    const [basic, pro, max] = await Promise.all([
      createMaker(null),
      createMaker("pro"),
      createMaker("max"),
    ]);
    const make = (maker: Maker) =>
      makePrivatePool({ ...maker, name: "Night Crew", adders: "everybody" });
    expect(await make(basic)).toEqual({ ok: false, code: "plan" });
    expect(await make(pro)).toMatchObject({ ok: true });
    expect(await make(pro)).toEqual({ ok: false, code: "full" });
    for (let made = 0; made < 5; made += 1) expect(await make(max)).toMatchObject({ ok: true });
    expect(await make(max)).toEqual({ ok: false, code: "full" });
  });

  it("makes one for two presses at once", async () => {
    const maker = await createMaker();
    const press = () => makePrivatePool({ ...maker, name: "Night Crew", adders: "managers" });
    const results = await Promise.all([press(), press(), press()]);
    expect(results.filter((one) => one.ok)).toHaveLength(1);
  });

  it("puts whoever made it in it", async () => {
    const maker = await createMaker();
    const poolId = await makePool(maker);
    expect(await findPrivatePool(maker.userId, poolId)).toMatchObject({
      role: "maker",
      name: "Night Crew",
    });
  });

  it("is not for somebody without a listener side, who is blocked, or who has no private pools", async () => {
    const maker = await createMaker();
    const make = () => makePrivatePool({ ...maker, name: "Night Crew", adders: "everybody" });
    setting.mode = "off";
    expect(await make()).toEqual({ ok: false, code: "not_there" });
    setting.mode = "testers";
    expect(await make()).toEqual({ ok: false, code: "not_there" });
    setting.mode = "open";
    await block(maker.userId);
    expect(await make()).toEqual({ ok: false, code: "not_there" });
    const artist = await createArtist();
    await createSubscription(artist.workspaceId, { plan: "pro", status: "active" });
    expect(await makePrivatePool({ ...artist, name: "Night Crew", adders: "everybody" })).toEqual({
      ok: false,
      code: "not_there",
    });
  });
});

describe("the list of somebody's pools", () => {
  it("counts people and the tracks that can be heard, each pool for itself", async () => {
    const maker = await createMaker("max");
    const [crew, label] = [await makePool(maker), await makePool(maker, "Label")];
    const friend = await bringIn(maker, crew);
    const { workspaceId, userId: addedBy } = maker;
    const heard = await createUploaded(workspaceId, "Night Drive");
    const archived = await createUploaded(workspaceId, "Old");
    await db()
      .insert(privatePoolTrack)
      .values(
        [heard, archived].map((trackId) => ({
          poolId: crew,
          workspaceId,
          trackId,
          addedBy,
          statementVersion: 1,
        })),
      );
    await db().update(track).set({ archivedAt: new Date() }).where(eq(track.id, archived));

    expect(await myPrivatePools(maker.userId)).toMatchObject([
      { id: crew, name: "Night Crew", role: "maker", people: 2, tracks: 1, newTracks: 0 },
      { id: label, name: "Label", role: "maker", people: 1, tracks: 0, newTracks: 0 },
    ]);
    expect(await myPrivatePools(friend)).toMatchObject([
      { id: crew, role: "member", people: 2, newTracks: 1 },
    ]);
    expect(await myPrivatePools(await createListener())).toEqual([]);
  });

  it("names the pools that close with whoever made them, also while they cannot open them", async () => {
    const maker = await createMaker();
    const poolId = await makePool(maker);
    const friend = await bringIn(maker, poolId);
    setting.mode = "off";
    expect(await poolsLeftBehind(maker.userId)).toEqual({ closes: ["Night Crew"], leaves: false });
    expect(await poolsLeftBehind(friend)).toEqual({ closes: [], leaves: true });
  });
});

describe("an invitation", () => {
  it("lets one person in, and then it is used", async () => {
    const maker = await createMaker();
    const poolId = await makePool(maker);
    const token = await linkFrom(maker.userId, poolId);
    const [first, second] = await Promise.all([createListener(), createListener()]);
    expect(await readInvitation(token)).toMatchObject({
      poolName: "Night Crew",
      inviter: "Nova",
      people: 1,
      tracks: 0,
    });
    expect(await joinPrivatePool({ userId: first, token })).toEqual({ ok: true, poolId });
    expect(await isIn(first, poolId)).toBe(true);
    expect(await joinPrivatePool({ userId: second, token })).toEqual(INVALID);
    expect(await readInvitation(token)).toBeNull();
    expect(await isIn(second, poolId)).toBe(false);
  });

  it("lets one of two in who press at the same moment", async () => {
    const maker = await createMaker();
    const poolId = await makePool(maker);
    const token = await linkFrom(maker.userId, poolId);
    const people = await Promise.all([createListener(), createListener(), createListener()]);
    const results = await Promise.all(people.map((userId) => joinPrivatePool({ userId, token })));
    expect(results.filter((one) => one.ok)).toHaveLength(1);
    expect(
      await db().select().from(privatePoolMember).where(eq(privatePoolMember.poolId, poolId)),
    ).toHaveLength(2);
  });

  it("stores no link, only a hash of it", async () => {
    const maker = await createMaker();
    const poolId = await makePool(maker);
    const token = await linkFrom(maker.userId, poolId, "Tom");
    const [row] = await db()
      .select()
      .from(privatePoolInvite)
      .where(eq(privatePoolInvite.poolId, poolId));
    expect(JSON.stringify(row)).not.toContain(token);
    expect(row).toMatchObject({ forWhom: "Tom", invitedBy: maker.userId });
  });

  /** Everything that ends a link gives the answer of one that never was. */
  const ends: Record<string, (made: { maker: Maker; poolId: string }) => Promise<unknown>> = {
    "its time is over": ({ poolId }) =>
      db()
        .update(privatePoolInvite)
        .set({ expiresAt: new Date(Date.now() - 1000) })
        .where(eq(privatePoolInvite.poolId, poolId)),
    "it was taken back": async ({ maker, poolId }) => {
      const desk = await privatePoolDesk(maker.userId, poolId);
      await takeBackInvitation({ userId: maker.userId, poolId, inviteId: desk!.open[0]!.id });
    },
    "the pool closed": ({ maker, poolId }) => closePrivatePool({ userId: maker.userId, poolId }),
    "whoever made the pool is blocked": ({ maker }) => block(maker.userId),
    "the plan ended": ({ maker }) =>
      db()
        .delete(workspaceSubscription)
        .where(eq(workspaceSubscription.workspaceId, maker.workspaceId)),
    "private pools are off": async () => {
      setting.mode = "off";
    },
  };
  for (const [why, end] of Object.entries(ends)) {
    it(`lets nobody in when ${why}`, async () => {
      const maker = await createMaker();
      const poolId = await makePool(maker);
      const token = await linkFrom(maker.userId, poolId);
      const userId = await createListener();
      await end({ maker, poolId });
      expect(await readInvitation(token)).toBeNull();
      expect(await joinPrivatePool({ userId, token })).toEqual(INVALID);
      setting.mode = "open";
      expect(await isIn(userId, poolId)).toBe(false);
    });
  }

  it("says the same about a link that never was", async () => {
    const userId = await createListener();
    for (const token of ["A".repeat(22), "", "not a token", randomUUID()]) {
      expect(await readInvitation(token)).toBeNull();
      expect(await joinPrivatePool({ userId, token })).toEqual(INVALID);
    }
  });

  it("counts only while whoever made it may still invite", async () => {
    const maker = await createMaker();
    const poolId = await makePool(maker);
    const manager = await bringIn(maker, poolId);
    const asManager = (isManager: boolean) =>
      setManager({ userId: maker.userId, poolId, otherId: manager, isManager });
    await asManager(true);
    const first = await linkFrom(manager, poolId);
    await asManager(false);
    expect(await readInvitation(first)).toBeNull();
    // A manager again: what they made before stays ended.
    await asManager(true);
    expect(await readInvitation(first)).toBeNull();
    const second = await linkFrom(manager, poolId);
    await block(manager);
    expect(await readInvitation(second)).toBeNull();
    await db().delete(poolBlock).where(eq(poolBlock.userId, manager));
    expect(await readInvitation(second)).not.toBeNull();
    await takeOutOfPrivatePool({ userId: maker.userId, poolId, otherId: manager });
    expect(await readInvitation(second)).toBeNull();
  });

  it("does not let somebody back in who was taken out, unless it is newer", async () => {
    const maker = await createMaker();
    const poolId = await makePool(maker);
    const ben = await bringIn(maker, poolId);
    const old = await linkFrom(maker.userId, poolId);
    await takeOutOfPrivatePool({ userId: maker.userId, poolId, otherId: ben });
    expect(await joinPrivatePool({ userId: ben, token: old })).toEqual(INVALID);
    expect(await isIn(ben, poolId)).toBe(false);
    // Somebody else may use it, and Ben one that was made for him after that.
    const fresh = await linkFrom(maker.userId, poolId);
    expect(await joinPrivatePool({ userId: ben, token: fresh })).toMatchObject({ ok: true });
    expect(await joinPrivatePool({ userId: await createListener(), token: old })).toMatchObject({
      ok: true,
    });
  });

  it("remembers that after they left the listener side and came back", async () => {
    const maker = await createMaker();
    const poolId = await makePool(maker);
    const ben = await createMaker(null);
    await joinPrivatePool({ userId: ben.userId, token: await linkFrom(maker.userId, poolId) });
    const old = await linkFrom(maker.userId, poolId);
    await takeOutOfPrivatePool({ userId: maker.userId, poolId, otherId: ben.userId });
    await db().delete(listenerProfile).where(eq(listenerProfile.userId, ben.userId));
    await saveListenerProfile(ben.userId, { publicName: "Benno", role: "dj", genres: [] });
    expect(await joinPrivatePool({ userId: ben.userId, token: old })).toEqual(INVALID);
  });

  it("stays unused when somebody opens it who is in the pool already", async () => {
    const maker = await createMaker();
    const poolId = await makePool(maker);
    const token = await linkFrom(maker.userId, poolId);
    expect(await joinPrivatePool({ userId: maker.userId, token })).toEqual({ ok: true, poolId });
    expect(await readInvitation(token)).not.toBeNull();
  });

  it("does not let in who is blocked, unconfirmed, no tester or without a listener side", async () => {
    const maker = await createMaker();
    const poolId = await makePool(maker);
    const token = await linkFrom(maker.userId, poolId);
    const [blocked, unconfirmed] = await Promise.all([createListener(), createListener()]);
    await block(blocked);
    await db().update(user).set({ emailVerified: false }).where(eq(user.id, unconfirmed));
    const artist = await createArtist();
    for (const userId of [blocked, unconfirmed, artist.userId]) {
      expect(await joinPrivatePool({ userId, token })).toMatchObject({ ok: false });
      expect(await isIn(userId, poolId)).toBe(false);
    }
    expect(await readInvitation(token)).not.toBeNull();
  });

  it("gives somebody a listener side only when it lets them in", async () => {
    const maker = await createMaker();
    const poolId = await makePool(maker);
    const old = await linkFrom(maker.userId, poolId);
    const { userId } = await createArtist();
    const newListener = { publicName: "Benno", role: "dj" as const, genres: [] };
    const sideOf = () =>
      db().select().from(listenerProfile).where(eq(listenerProfile.userId, userId));

    await db().insert(privatePoolTakenOut).values({
      poolId,
      workspaceId: maker.workspaceId,
      userId,
    });
    expect(await joinPrivatePool({ userId, token: old, newListener })).toEqual(INVALID);
    expect(await sideOf()).toEqual([]);

    const token = await linkFrom(maker.userId, poolId);
    expect(await joinPrivatePool({ userId, token, newListener })).toEqual({ ok: true, poolId });
    expect(await sideOf()).toMatchObject([{ publicName: "Benno", role: "dj" }]);
    expect(await isIn(userId, poolId)).toBe(true);
  });
});

describe("the room in a pool", () => {
  /** Fills it up to this many, without going through a link each time. */
  async function fillTo(poolId: string, workspaceId: string, people: number) {
    const rows = await db()
      .insert(user)
      .values(
        Array.from({ length: people - 1 }, () => ({
          name: "Guest",
          email: `guest-${randomUUID()}@example.com`,
          emailVerified: true,
        })),
      )
      .returning({ id: user.id });
    await db()
      .insert(listenerProfile)
      .values(rows.map(({ id }) => ({ userId: id, publicName: "Guest", role: "dj" as const })));
    await db()
      .insert(privatePoolMember)
      .values(rows.map(({ id }) => ({ userId: id, poolId, workspaceId })));
  }

  it("counts people and open links when somebody invites", async () => {
    const maker = await createMaker();
    const poolId = await makePool(maker);
    await fillTo(poolId, maker.workspaceId, 48);
    const invite = () => inviteToPrivatePool({ userId: maker.userId, poolId, forWhom: null });
    expect(await invite()).toMatchObject({ ok: true });
    expect(await invite()).toMatchObject({ ok: true });
    expect(await invite()).toEqual({ ok: false, code: "full" });
    // One that is over makes room.
    const desk = await privatePoolDesk(maker.userId, poolId);
    await db()
      .update(privatePoolInvite)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(privatePoolInvite.id, desk!.open[0]!.id));
    expect(await invite()).toMatchObject({ ok: true });
  });

  it("is asked again when somebody joins", async () => {
    const maker = await createMaker();
    const poolId = await makePool(maker);
    const token = await linkFrom(maker.userId, poolId);
    await fillTo(poolId, maker.workspaceId, 50);
    expect(await joinPrivatePool({ userId: await createListener(), token })).toEqual(INVALID);
  });
});

describe("when a plan ends", () => {
  it("keeps the pool and the people, and takes nobody new", async () => {
    const maker = await createMaker();
    const poolId = await makePool(maker);
    const friend = await bringIn(maker, poolId);
    await db()
      .delete(workspaceSubscription)
      .where(eq(workspaceSubscription.workspaceId, maker.workspaceId));
    expect(await isIn(friend, poolId)).toBe(true);
    expect(await privatePoolDesk(maker.userId, poolId)).toMatchObject({ rests: true });
    expect(await inviteToPrivatePool({ userId: maker.userId, poolId, forWhom: null })).toEqual({
      ok: false,
      code: "rests",
    });
    expect(await takeOutOfPrivatePool({ userId: maker.userId, poolId, otherId: friend })).toBe(
      true,
    );
  });

  it("lets the oldest pools go on when the plan has fewer", async () => {
    const maker = await createMaker("max");
    const [oldest, newest] = [await makePool(maker, "First"), await makePool(maker, "Second")];
    await db()
      .update(workspaceSubscription)
      .set({ plan: "pro" })
      .where(eq(workspaceSubscription.workspaceId, maker.workspaceId));
    expect(await privatePoolDesk(maker.userId, oldest)).toMatchObject({ rests: false });
    expect(await privatePoolDesk(maker.userId, newest)).toMatchObject({ rests: true });
  });
});

describe("who may do what", () => {
  async function createFull() {
    const maker = await createMaker();
    const poolId = await makePool(maker);
    const [manager, other, member, guest] = [
      await bringIn(maker, poolId),
      await bringIn(maker, poolId),
      await bringIn(maker, poolId, "Tom"),
      await createListener(),
    ];
    for (const otherId of [manager, other]) {
      await setManager({ userId: maker.userId, poolId, otherId, isManager: true });
    }
    return { maker, poolId, manager, other, member, guest };
  }

  it("lets nobody but the managers see the desk, and a guest nothing at all", async () => {
    const { maker, poolId, manager, member, guest } = await createFull();
    await linkFrom(manager, poolId, "Kim");
    expect((await privatePoolDesk(maker.userId, poolId))?.open).toMatchObject([
      { forWhom: "Kim", inviter: "Mara", inviterId: manager },
    ]);
    expect(await privatePoolDesk(manager, poolId)).not.toBeNull();
    expect(await privatePoolDesk(member, poolId)).toBeNull();
    expect(await privatePoolDesk(guest, poolId)).toBeNull();
    expect(await listPeople(guest, poolId)).toEqual([]);
  });

  it("shows everybody in it the people, and the managers alone how they came", async () => {
    const { maker, poolId, manager, member } = await createFull();
    const seenBy = async (userId: string) =>
      (await listPeople(userId, poolId)).find((person) => person.userId === member);
    expect(await seenBy(member)).toMatchObject({ name: "Mara", role: "member", cameWith: null });
    for (const userId of [manager, maker.userId]) {
      expect(await seenBy(userId)).toMatchObject({ cameWith: { forWhom: "Tom", inviter: "Nova" } });
    }
    expect((await listPeople(member, poolId)).map((person) => person.role)).toEqual([
      "maker",
      "manager",
      "manager",
      "member",
    ]);
  });

  it("lets only the maker and the managers invite", async () => {
    const { maker, poolId, manager, member, guest } = await createFull();
    const invite = (userId: string) => inviteToPrivatePool({ userId, poolId, forWhom: null });
    expect(await invite(maker.userId)).toMatchObject({ ok: true });
    expect(await invite(manager)).toMatchObject({ ok: true });
    expect(await invite(member)).toEqual({ ok: false, code: "not_allowed" });
    expect(await invite(guest)).toEqual({ ok: false, code: "not_allowed" });
  });

  it("lets a manager take out members only, and nobody the maker", async () => {
    const { maker, poolId, manager, other, member, guest } = await createFull();
    const takeOut = (userId: string, otherId: string) =>
      takeOutOfPrivatePool({ userId, poolId, otherId });
    expect(await takeOut(member, other)).toBe(false);
    expect(await takeOut(guest, member)).toBe(false);
    expect(await takeOut(manager, other)).toBe(false);
    expect(await takeOut(manager, maker.userId)).toBe(false);
    expect(await takeOut(maker.userId, maker.userId)).toBe(false);
    expect(await takeOut(manager, manager)).toBe(false);
    expect(await takeOut(manager, member)).toBe(true);
    expect(await takeOut(maker.userId, other)).toBe(true);
    expect((await listPeople(maker.userId, poolId)).map((person) => person.userId)).toEqual([
      maker.userId,
      manager,
    ]);
  });

  it("lets only the maker name managers, change the pool and close it", async () => {
    const { maker, poolId, manager, member } = await createFull();
    for (const userId of [manager, member]) {
      const change = { name: "Mine now", adders: "managers" as const };
      expect(await setManager({ userId, poolId, otherId: member, isManager: true })).toBe(false);
      expect(await changePrivatePool({ userId, poolId, ...change })).toBe(false);
      expect(await closePrivatePool({ userId, poolId })).toBe(false);
    }
    expect(
      await changePrivatePool({
        userId: maker.userId,
        poolId,
        name: "Day Crew",
        adders: "managers",
      }),
    ).toBe(true);
    expect(await findPrivatePool(member, poolId)).toMatchObject({
      name: "Day Crew",
      adders: "managers",
    });
    expect(await closePrivatePool({ userId: maker.userId, poolId })).toBe(true);
    expect(await db().select().from(privatePool).where(eq(privatePool.id, poolId))).toEqual([]);
  });

  it("lets everybody leave but the maker, also when private pools are not there for them", async () => {
    const { maker, poolId, manager, member } = await createFull();
    expect(await leavePrivatePool({ userId: maker.userId, poolId })).toBe(false);
    expect(await leavePrivatePool({ userId: member, poolId })).toBe(true);
    setting.mode = "off";
    expect(await leavePrivatePool({ userId: manager, poolId })).toBe(true);
    setting.mode = "open";
    expect(await isIn(member, poolId)).toBe(false);
    expect(await isIn(manager, poolId)).toBe(false);
    // Nobody took them out: a link from before would let them in again.
    const takenOut = await db()
      .select()
      .from(privatePoolTakenOut)
      .where(and(eq(privatePoolTakenOut.poolId, poolId), eq(privatePoolTakenOut.userId, member)));
    expect(takenOut).toEqual([]);
  });

  it("takes back only a link of this pool", async () => {
    const { poolId, manager } = await createFull();
    const stranger = await createMaker();
    const theirPool = await makePool(stranger);
    const theirs = await linkFrom(stranger.userId, theirPool);
    const [row] = await db()
      .select({ id: privatePoolInvite.id })
      .from(privatePoolInvite)
      .where(eq(privatePoolInvite.poolId, theirPool));
    expect(await takeBackInvitation({ userId: manager, poolId, inviteId: row!.id })).toBe(false);
    expect(await readInvitation(theirs)).not.toBeNull();
  });
});

describe("what is tidied every hour", () => {
  it("deletes links that are over and lets go of who was taken out once no link can be older", async () => {
    const maker = await createMaker();
    const poolId = await makePool(maker);
    const [lately, longAgo] = [await bringIn(maker, poolId), await bringIn(maker, poolId)];
    const [over, open] = [
      await linkFrom(maker.userId, poolId, "Over"),
      await linkFrom(maker.userId, poolId, "Open"),
    ];
    for (const otherId of [lately, longAgo]) {
      await takeOutOfPrivatePool({ userId: maker.userId, poolId, otherId });
    }
    await db()
      .update(privatePoolInvite)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(privatePoolInvite.forWhom, "Over"));
    await db()
      .update(privatePoolTakenOut)
      .set({ takenOutAt: sql`now() - interval '14 days 1 minute'` })
      .where(eq(privatePoolTakenOut.userId, longAgo));
    await tidyPrivatePools();
    const links = await db()
      .select({ forWhom: privatePoolInvite.forWhom })
      .from(privatePoolInvite)
      .where(eq(privatePoolInvite.poolId, poolId));
    expect(links).toEqual([{ forWhom: "Open" }]);
    const takenOut = await db()
      .select({ userId: privatePoolTakenOut.userId })
      .from(privatePoolTakenOut)
      .where(eq(privatePoolTakenOut.poolId, poolId));
    expect(takenOut).toEqual([{ userId: lately }]);
    expect(await readInvitation(over)).toBeNull();
    expect(await readInvitation(open)).not.toBeNull();
  });
});

describe("leaving LinkTrack as a listener", () => {
  const leave = (userId: string) => leavePool({ userId, signedInAt: new Date() });

  it("closes the pools somebody made and takes them out of the others", async () => {
    const maker = await createMaker();
    const own = await makePool(maker);
    const friend = await bringIn(maker, own);
    const host = await createMaker();
    const other = await makePool(host, "Theirs");
    await joinPrivatePool({ userId: maker.userId, token: await linkFrom(host.userId, other) });
    expect(await leave(maker.userId)).toMatchObject({ ok: true });
    expect(await isIn(friend, own)).toBe(false);
    expect(await db().select().from(privatePool).where(eq(privatePool.id, own))).toEqual([]);
    expect(
      await db().select().from(privatePoolMember).where(eq(privatePoolMember.userId, maker.userId)),
    ).toEqual([]);
    expect(await db().select().from(privatePool).where(eq(privatePool.id, other))).toHaveLength(1);
  });

  it("waits for a pool before it takes the account or the listener, in the order of everybody else", async () => {
    const maker = await createMaker();
    const poolId = await makePool(maker);
    let leaving: ReturnType<typeof leave> | undefined;
    await db().transaction(async (tx) => {
      await tx.select().from(privatePool).where(eq(privatePool.id, poolId)).for("no key update");
      leaving = leave(maker.userId);
      await vi.waitFor(async () => {
        const waiting = await db().execute(
          sql`select 1 from pg_stat_activity
              where datname = current_database() and wait_event_type = 'Lock'`,
        );
        expect(waiting.rows.length).toBeGreaterThan(0);
      });
      // Whoever takes somebody out needs the first one next, and whoever joins
      // the second. Both must be free.
      await tx
        .select({ id: user.id })
        .from(user)
        .where(eq(user.id, maker.userId))
        .for("key share", { noWait: true });
      await tx
        .select({ userId: listenerProfile.userId })
        .from(listenerProfile)
        .where(eq(listenerProfile.userId, maker.userId))
        .for("key share", { noWait: true });
    });
    expect(await leaving).toMatchObject({ ok: true });
  });
});
