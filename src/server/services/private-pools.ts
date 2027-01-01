import "server-only";
import { and, asc, count, desc, eq, gt, inArray, lt, lte, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { generateListenToken, hashListenToken, isListenTokenFormat } from "@/server/crypto/tokens";
import { db } from "@/server/db/client";
import {
  listenerProfile,
  privatePool,
  privatePoolInvite,
  privatePoolMember,
  privatePoolTakenOut,
  workspace,
} from "@/server/db/schema";
import type { ListenerProfileInput, ListenerRole } from "@/server/domain/listener-profile";
import {
  INVITE_DAYS,
  mayTakeOut,
  privatePoolLimits,
  privatePoolRights,
  type PrivatePoolAdders,
  type PrivatePoolLimits,
  type PrivatePoolRole,
} from "@/server/domain/private-pool";
import {
  countInPrivatePools,
  findOpenInvitation,
  findPrivatePool,
  listNewPrivateTracks,
  listPrivatePools,
  roleInPool,
  takesPartNow,
  type PoolNumbers,
  type PrivatePoolInside,
} from "@/server/repositories/private-pool-access";
import { effectivePlan } from "./plans";

/*
 * Making a private pool, getting in, and who may do what (ADR-0012, sections 3,
 * 4 and 6). Everything that changes a pool locks its row first, and only then
 * touches people or links.
 */

export type Transaction = Parameters<Parameters<ReturnType<typeof db>["transaction"]>[0]>[0];
type Reader = Pick<Transaction, "select">;

export const limitsOf = async (workspaceId: string): Promise<PrivatePoolLimits> =>
  privatePoolLimits(await effectivePlan(workspaceId));

/** False when the pool closed in the meantime. */
export async function lockPool(tx: Transaction, poolId: string): Promise<boolean> {
  const rows = await tx
    .select({ id: privatePool.id })
    .from(privatePool)
    .where(eq(privatePool.id, poolId))
    .for("no key update");
  return rows.length > 0;
}

/**
 * For somebody who leaves LinkTrack as a listener: their pools close and their
 * places go, and both are behind this lock. Call it before locking the account
 * or the listener: whoever takes somebody out needs the first one second, and
 * whoever joins the other.
 */
export async function lockPoolsOf(tx: Transaction, userId: string): Promise<void> {
  const theirs = tx
    .select({ poolId: privatePoolMember.poolId })
    .from(privatePoolMember)
    .where(eq(privatePoolMember.userId, userId));
  await tx
    .select({ id: privatePool.id })
    .from(privatePool)
    .where(inArray(privatePool.id, theirs))
    .orderBy(asc(privatePool.id))
    .for("no key update");
}

/**
 * A pool rests when its workspace has more of them than its plan: the oldest
 * go on. It can be heard as before, and takes no new people and no new tracks.
 */
export async function poolRests(
  reader: Reader,
  pool: { id: string; workspaceId: string },
  limits: PrivatePoolLimits,
): Promise<boolean> {
  const pools = await reader
    .select({ id: privatePool.id })
    .from(privatePool)
    .where(eq(privatePool.workspaceId, pool.workspaceId))
    .orderBy(asc(privatePool.createdAt), asc(privatePool.id))
    .limit(limits.pools);
  return !pools.some(({ id }) => id === pool.id);
}

const countPeople = async (reader: Reader, poolId: string): Promise<number> => {
  const [row] = await reader
    .select({ value: count() })
    .from(privatePoolMember)
    .where(eq(privatePoolMember.poolId, poolId));
  return row?.value ?? 0;
};

const isOpen = gt(privatePoolInvite.expiresAt, sql`now()`);

export type MakePoolResult =
  | { ok: true; poolId: string }
  /** `not_there`: no private pools for this account, or it has no listener side yet. */
  | { ok: false; code: "not_there" | "plan" | "full" };

/** The workspace's row is locked, so that two presses at once cannot pass the plan's number. */
export async function makePrivatePool(input: {
  workspaceId: string;
  userId: string;
  name: string;
  adders: PrivatePoolAdders;
}): Promise<MakePoolResult> {
  const { workspaceId, userId, name, adders } = input;
  const limits = await limitsOf(workspaceId);
  return db().transaction(async (tx) => {
    await tx
      .select({ id: workspace.id })
      .from(workspace)
      .where(eq(workspace.id, workspaceId))
      .for("no key update");
    const [listener] = await tx
      .select({ userId: listenerProfile.userId })
      .from(listenerProfile)
      .where(eq(listenerProfile.userId, userId))
      .for("key share");
    if (!listener || !(await takesPartNow(userId, tx))) {
      return { ok: false, code: "not_there" };
    }
    if (limits.pools === 0) return { ok: false, code: "plan" };
    const [made] = await tx
      .select({ value: count() })
      .from(privatePool)
      .where(eq(privatePool.workspaceId, workspaceId));
    if ((made?.value ?? 0) >= limits.pools) return { ok: false, code: "full" };
    const [pool] = await tx
      .insert(privatePool)
      .values({ workspaceId, makerId: userId, name, adders })
      .returning({ id: privatePool.id });
    if (!pool) throw new Error("the pool was not stored");
    await tx.insert(privatePoolMember).values({ poolId: pool.id, workspaceId, userId });
    return { ok: true, poolId: pool.id };
  });
}

/** The pools somebody is in, each with what is inside and how many tracks are new to them. */
export async function myPrivatePools(
  userId: string,
): Promise<(PrivatePoolInside & PoolNumbers & { newTracks: number })[]> {
  const [pools, fresh] = await Promise.all([
    listPrivatePools(userId),
    listNewPrivateTracks(userId),
  ]);
  const numbers = await countInPrivatePools(pools.map((pool) => pool.id));
  return pools.map((pool) => ({
    ...pool,
    ...(numbers.get(pool.id) ?? { people: 0, tracks: 0 }),
    newTracks: fresh.filter(({ poolId }) => poolId === pool.id).length,
  }));
}

/**
 * What becomes of somebody's pools when they leave LinkTrack as a listener:
 * their own close, and they leave those of others. Also those they cannot open
 * now: it happens all the same.
 */
export async function poolsLeftBehind(
  userId: string,
): Promise<{ closes: string[]; leaves: boolean }> {
  const rows = await db()
    .select({ name: privatePool.name, makerId: privatePool.makerId })
    .from(privatePoolMember)
    .innerJoin(privatePool, eq(privatePool.id, privatePoolMember.poolId))
    .where(eq(privatePoolMember.userId, userId))
    .orderBy(asc(privatePool.createdAt), asc(privatePool.id));
  const own = rows.filter(({ makerId }) => makerId === userId);
  return { closes: own.map(({ name }) => name), leaves: rows.length > own.length };
}

/** What a pool's maker may still make, for the page that makes one. */
export async function roomForPools(
  workspaceId: string,
): Promise<{ limits: PrivatePoolLimits; made: number }> {
  const [limits, [made]] = await Promise.all([
    limitsOf(workspaceId),
    db()
      .select({ value: count() })
      .from(privatePool)
      .where(eq(privatePool.workspaceId, workspaceId)),
  ]);
  return { limits, made: made?.value ?? 0 };
}

export type InviteResult =
  { ok: true; token: string } | { ok: false; code: "not_allowed" | "rests" | "full" };

/** One link for one person. The token is returned once and stored nowhere. */
export async function inviteToPrivatePool(input: {
  userId: string;
  poolId: string;
  forWhom: string | null;
}): Promise<InviteResult> {
  const { userId, poolId, forWhom } = input;
  const seen = await findPrivatePool(userId, poolId);
  if (!seen) return { ok: false, code: "not_allowed" };
  const limits = await limitsOf(seen.workspaceId);
  return db().transaction(async (tx) => {
    const pool = (await lockPool(tx, poolId)) ? await findPrivatePool(userId, poolId, tx) : null;
    if (!pool || !privatePoolRights(pool.role, pool.adders).invite) {
      return { ok: false, code: "not_allowed" };
    }
    if (await poolRests(tx, pool, limits)) return { ok: false, code: "rests" };
    await tx
      .delete(privatePoolInvite)
      .where(
        and(eq(privatePoolInvite.poolId, poolId), lte(privatePoolInvite.expiresAt, sql`now()`)),
      );
    const [open] = await tx
      .select({ value: count() })
      .from(privatePoolInvite)
      .where(eq(privatePoolInvite.poolId, poolId));
    if ((await countPeople(tx, poolId)) + (open?.value ?? 0) >= limits.people) {
      return { ok: false, code: "full" };
    }
    const { token, hash } = generateListenToken();
    await tx.insert(privatePoolInvite).values({
      poolId,
      workspaceId: pool.workspaceId,
      tokenHash: hash,
      invitedBy: userId,
      forWhom,
      // Not now(), which is when the transaction began: somebody may have been
      // taken out while this one waited for the lock.
      createdAt: sql`clock_timestamp()`,
      expiresAt: sql`now() + make_interval(days => ${INVITE_DAYS})`,
    });
    return { ok: true, token };
  });
}

export interface Invitation {
  /** Not for the page: it only answers whether the visitor is in there already. */
  poolId: string;
  poolName: string;
  /** The listener name of whoever made the link. */
  inviter: string;
  people: number;
  tracks: number;
}

/** What somebody reads before they join. Null for every link that lets nobody in, whatever the reason. */
export async function readInvitation(token: string): Promise<Invitation | null> {
  if (!isListenTokenFormat(token)) return null;
  const found = await findOpenInvitation(hashListenToken(token));
  if (!found) return null;
  const limits = await limitsOf(found.workspaceId);
  const [rests, numbers] = await Promise.all([
    poolRests(db(), { id: found.poolId, workspaceId: found.workspaceId }, limits),
    countInPrivatePools([found.poolId]),
  ]);
  const inside = numbers.get(found.poolId);
  if (rests || !inside || inside.people >= limits.people) return null;
  const { poolId, poolName, inviter } = found;
  return { poolId, poolName, inviter, ...inside };
}

export type JoinResult =
  | { ok: true; poolId: string }
  /** `not_there`: the link is good, and this account has no private pools or no listener side. */
  | { ok: false; code: "invalid" | "not_there" };

const INVALID: JoinResult = { ok: false, code: "invalid" };

/**
 * Uses the link up and lets one person in. A refusal leaves the link as it
 * was. For somebody who is in the pool already it is only the way there.
 */
export async function joinPrivatePool(input: {
  userId: string;
  token: string;
  /** Who they are, from somebody without a listener side. They get one together with their place. */
  newListener?: ListenerProfileInput | null;
}): Promise<JoinResult> {
  const { userId, token, newListener = null } = input;
  if (!isListenTokenFormat(token)) return INVALID;
  const hash = hashListenToken(token);
  const seen = await findOpenInvitation(hash);
  if (!seen) return INVALID;
  const { poolId, workspaceId } = seen;
  const limits = await limitsOf(workspaceId);
  return db().transaction(async (tx): Promise<JoinResult> => {
    const invitation = (await lockPool(tx, poolId)) ? await findOpenInvitation(hash, tx) : null;
    if (!invitation) return INVALID;
    if (await findPrivatePool(userId, poolId, tx)) return { ok: true, poolId };
    const [listener] = await tx
      .select({ userId: listenerProfile.userId })
      .from(listenerProfile)
      .where(eq(listenerProfile.userId, userId))
      .for("key share");
    if (!(listener || newListener) || !(await takesPartNow(userId, tx))) {
      return { ok: false, code: "not_there" };
    }
    const [takenOut] = await tx
      .select({ userId: privatePoolTakenOut.userId })
      .from(privatePoolTakenOut)
      .where(
        and(
          eq(privatePoolTakenOut.poolId, poolId),
          eq(privatePoolTakenOut.userId, userId),
          sql`${privatePoolTakenOut.takenOutAt} >= (
            select ${privatePoolInvite.createdAt} from ${privatePoolInvite}
            where ${privatePoolInvite.id} = ${invitation.id})`,
        ),
      );
    if (takenOut) return INVALID;
    if (await poolRests(tx, { id: poolId, workspaceId }, limits)) return INVALID;
    if ((await countPeople(tx, poolId)) >= limits.people) return INVALID;
    if (!listener && newListener) {
      // One that was made in another window in the meantime stays as it is.
      await tx
        .insert(listenerProfile)
        .values({ userId, ...newListener })
        .onConflictDoNothing();
    }
    await tx.delete(privatePoolInvite).where(eq(privatePoolInvite.id, invitation.id));
    await tx.insert(privatePoolMember).values({
      poolId,
      workspaceId,
      userId,
      invitedBy: invitation.inviterId,
      invitedAs: invitation.forWhom,
    });
    return { ok: true, poolId };
  });
}

/** Changes a pool as somebody who is in it now, with its row locked. False for everybody else. */
async function changeAs(
  { userId, poolId }: { userId: string; poolId: string },
  change: (tx: Transaction, role: PrivatePoolRole) => Promise<boolean>,
): Promise<boolean> {
  return db().transaction(async (tx) => {
    const pool = (await lockPool(tx, poolId)) ? await findPrivatePool(userId, poolId, tx) : null;
    return pool ? change(tx, pool.role) : false;
  });
}

/** Takes a link back before somebody used it. */
export const takeBackInvitation = (input: {
  userId: string;
  poolId: string;
  inviteId: string;
}): Promise<boolean> =>
  changeAs(input, async (tx, role) => {
    if (role === "member") return false;
    const gone = await tx
      .delete(privatePoolInvite)
      .where(
        and(eq(privatePoolInvite.poolId, input.poolId), eq(privatePoolInvite.id, input.inviteId)),
      )
      .returning({ id: privatePoolInvite.id });
    return gone.length > 0;
  });

async function roleOf(tx: Transaction, poolId: string, userId: string) {
  const [row] = await tx
    .select({ role: roleInPool })
    .from(privatePoolMember)
    .innerJoin(privatePool, eq(privatePool.id, privatePoolMember.poolId))
    .where(and(eq(privatePoolMember.poolId, poolId), eq(privatePoolMember.userId, userId)));
  return row?.role ?? null;
}

/**
 * Takes somebody out, from their next request on. The tracks they added and
 * the links they made go with their row. A link from before does not let them
 * in again.
 */
export const takeOutOfPrivatePool = (input: {
  userId: string;
  poolId: string;
  otherId: string;
}): Promise<boolean> =>
  changeAs(input, async (tx, role) => {
    const { poolId, otherId } = input;
    const other = await roleOf(tx, poolId, otherId);
    if (!other || !mayTakeOut(role, other)) return false;
    const [out] = await tx
      .delete(privatePoolMember)
      .where(and(eq(privatePoolMember.poolId, poolId), eq(privatePoolMember.userId, otherId)))
      .returning({ workspaceId: privatePoolMember.workspaceId });
    if (!out) return false;
    // Not now(), as with a link: this may have waited for the lock.
    const takenOutAt = sql`clock_timestamp()`;
    await tx
      .insert(privatePoolTakenOut)
      .values({ poolId, workspaceId: out.workspaceId, userId: otherId, takenOutAt })
      .onConflictDoUpdate({
        target: [privatePoolTakenOut.poolId, privatePoolTakenOut.userId],
        set: { takenOutAt },
      });
    return true;
  });

/**
 * Somebody leaves. It asks for nothing but their place, so that nobody is kept
 * in a pool they cannot open any more. Whoever made the pool closes it instead.
 */
export async function leavePrivatePool(input: {
  userId: string;
  poolId: string;
}): Promise<boolean> {
  const { userId, poolId } = input;
  return db().transaction(async (tx) => {
    if (!(await lockPool(tx, poolId))) return false;
    const role = await roleOf(tx, poolId, userId);
    if (role === null || role === "maker") return false;
    await tx
      .delete(privatePoolMember)
      .where(and(eq(privatePoolMember.poolId, poolId), eq(privatePoolMember.userId, userId)));
    return true;
  });
}

/** Names a manager, or ends it. The open links of somebody who is none any more end as well. */
export const setManager = (input: {
  userId: string;
  poolId: string;
  otherId: string;
  isManager: boolean;
}): Promise<boolean> =>
  changeAs(input, async (tx, role) => {
    const { userId, poolId, otherId, isManager } = input;
    if (role !== "maker" || otherId === userId) return false;
    const changed = await tx
      .update(privatePoolMember)
      .set({ isManager })
      .where(and(eq(privatePoolMember.poolId, poolId), eq(privatePoolMember.userId, otherId)))
      .returning({ userId: privatePoolMember.userId });
    if (!isManager) {
      await tx
        .delete(privatePoolInvite)
        .where(and(eq(privatePoolInvite.poolId, poolId), eq(privatePoolInvite.invitedBy, otherId)));
    }
    return changed.length > 0;
  });

/** Another name, or others who may add tracks. What is in the pool stays. */
export const changePrivatePool = (input: {
  userId: string;
  poolId: string;
  name: string;
  adders: PrivatePoolAdders;
}): Promise<boolean> =>
  changeAs(input, async (tx, role) => {
    if (role !== "maker") return false;
    await tx
      .update(privatePool)
      .set({ name: input.name, adders: input.adders })
      .where(eq(privatePool.id, input.poolId));
    return true;
  });

/** Closes the pool for everybody, for good. The music stays with its artists. */
export const closePrivatePool = (input: { userId: string; poolId: string }): Promise<boolean> =>
  changeAs(input, async (tx, role) => {
    if (role !== "maker") return false;
    await tx.delete(privatePool).where(eq(privatePool.id, input.poolId));
    return true;
  });

export interface PrivatePoolPerson {
  userId: string;
  name: string;
  /** What they do with music, from their listener side. */
  work: ListenerRole;
  role: PrivatePoolRole;
  joinedAt: Date;
  /** Whose link let them in and for whom it was. Only for whoever manages the pool. */
  cameWith: { inviter: string | null; forWhom: string | null } | null;
}

/** Everybody in a pool, for somebody who is in it: who made it, the managers, and then by when they came. */
export async function listPeople(userId: string, poolId: string): Promise<PrivatePoolPerson[]> {
  const pool = await findPrivatePool(userId, poolId);
  if (!pool) return [];
  const inviter = alias(listenerProfile, "inviter");
  const rows = await db()
    .select({
      userId: privatePoolMember.userId,
      name: listenerProfile.publicName,
      work: listenerProfile.role,
      role: roleInPool,
      joinedAt: privatePoolMember.joinedAt,
      inviter: inviter.publicName,
      forWhom: privatePoolMember.invitedAs,
    })
    .from(privatePoolMember)
    .innerJoin(privatePool, eq(privatePool.id, privatePoolMember.poolId))
    .innerJoin(listenerProfile, eq(listenerProfile.userId, privatePoolMember.userId))
    .leftJoin(inviter, eq(inviter.userId, privatePoolMember.invitedBy))
    .where(eq(privatePoolMember.poolId, poolId))
    .orderBy(
      desc(eq(privatePool.makerId, privatePoolMember.userId)),
      desc(privatePoolMember.isManager),
      asc(privatePoolMember.joinedAt),
      asc(privatePoolMember.userId),
    );
  const manages = pool.role !== "member";
  return rows.map(({ inviter: name, forWhom, ...person }) => ({
    ...person,
    cameWith: manages && (name !== null || forWhom !== null) ? { inviter: name, forWhom } : null,
  }));
}

export interface OpenInvitation {
  id: string;
  forWhom: string | null;
  inviterId: string;
  inviter: string;
  createdAt: Date;
  expiresAt: Date;
}

/** What whoever manages a pool needs: the open links, and how much room is left. Null for everybody else. */
export async function privatePoolDesk(userId: string, poolId: string) {
  const pool = await findPrivatePool(userId, poolId);
  if (!pool || pool.role === "member") return null;
  const limits = await limitsOf(pool.workspaceId);
  const [open, people, rests]: [OpenInvitation[], number, boolean] = await Promise.all([
    db()
      .select({
        id: privatePoolInvite.id,
        forWhom: privatePoolInvite.forWhom,
        inviterId: privatePoolInvite.invitedBy,
        inviter: listenerProfile.publicName,
        createdAt: privatePoolInvite.createdAt,
        expiresAt: privatePoolInvite.expiresAt,
      })
      .from(privatePoolInvite)
      .innerJoin(listenerProfile, eq(listenerProfile.userId, privatePoolInvite.invitedBy))
      .where(and(eq(privatePoolInvite.poolId, poolId), isOpen))
      .orderBy(desc(privatePoolInvite.createdAt), desc(privatePoolInvite.id)),
    countPeople(db(), poolId),
    poolRests(db(), pool, limits),
  ]);
  return { pool, open, people, rests, room: limits.people };
}

/**
 * Forgets links that are over, and who was taken out once every link from
 * before that is over too. Also while private pools are off.
 */
export async function tidyPrivatePools(): Promise<void> {
  await db()
    .delete(privatePoolInvite)
    .where(lte(privatePoolInvite.expiresAt, sql`now()`));
  await db()
    .delete(privatePoolTakenOut)
    .where(lt(privatePoolTakenOut.takenOutAt, sql`now() - make_interval(days => ${INVITE_DAYS})`));
}
