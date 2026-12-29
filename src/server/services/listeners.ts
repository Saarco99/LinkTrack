import "server-only";
import { and, asc, eq } from "drizzle-orm";
import { env } from "@/lib/env";
import { db } from "@/server/db/client";
import {
  listenerProfile,
  poolEntry,
  poolListen,
  track,
  user,
  workspaceMember,
} from "@/server/db/schema";
import { knownGenres, type Genre } from "@/server/domain/genres";
import type { ListenerProfileInput, ListenerRole } from "@/server/domain/listener-profile";
import { poolOpenTo } from "@/server/domain/pool-access";

/** Leaving needs a sign-in from the last day, not a forgotten session. */
const FRESH_SESSION_MS = 24 * 60 * 60 * 1000;

export interface ListenerProfile {
  publicName: string;
  role: ListenerRole;
  genres: Genre[];
}

export function poolIsOff(): boolean {
  return env().POOL_MODE === "off";
}

/** Whether the pool exists for this address; until it opens, only for the testers. */
export function poolIsOpenTo(email: string): boolean {
  const { POOL_MODE: mode, POOL_TESTERS: testers } = env();
  return poolOpenTo(email, { mode, testers });
}

/** The pool as an artist meets it: "Put in the pool" on a track. Google may sign in an unconfirmed address. */
export const poolIsThereFor = (account: { email: string; emailVerified: boolean }): boolean =>
  account.emailVerified && poolIsOpenTo(account.email);

export async function getListenerProfile(userId: string): Promise<ListenerProfile | null> {
  const [row] = await db()
    .select({
      publicName: listenerProfile.publicName,
      role: listenerProfile.role,
      genres: listenerProfile.genres,
    })
    .from(listenerProfile)
    .where(eq(listenerProfile.userId, userId));
  return row ? { ...row, genres: knownGenres(row.genres) } : null;
}

/** Creates the listener side of the account, or changes it. */
export async function saveListenerProfile(
  userId: string,
  profile: ListenerProfileInput,
): Promise<void> {
  await db()
    .insert(listenerProfile)
    .values({ userId, ...profile })
    .onConflictDoUpdate({
      target: listenerProfile.userId,
      set: { ...profile, updatedAt: new Date() },
    });
}

/** The account, its listener side and what was heard in the pool, for "Download my data". */
export async function listenerData(userId: string) {
  const [row] = await db()
    .select({
      account: {
        name: user.name,
        email: user.email,
        emailConfirmed: user.emailVerified,
        createdAt: user.createdAt,
      },
      listener: {
        publicName: listenerProfile.publicName,
        role: listenerProfile.role,
        genres: listenerProfile.genres,
        createdAt: listenerProfile.createdAt,
        updatedAt: listenerProfile.updatedAt,
      },
    })
    .from(user)
    .innerJoin(listenerProfile, eq(listenerProfile.userId, user.id))
    .where(eq(user.id, userId));
  if (!row) return null;
  const heard = await db()
    .select({ day: poolListen.day, track: track.title, bytesReceived: poolListen.bytesServed })
    .from(poolListen)
    .innerJoin(
      poolEntry,
      and(eq(poolEntry.workspaceId, poolListen.workspaceId), eq(poolEntry.id, poolListen.entryId)),
    )
    .innerJoin(
      track,
      and(eq(track.workspaceId, poolEntry.workspaceId), eq(track.id, poolEntry.trackId)),
    )
    .where(eq(poolListen.userId, userId))
    .orderBy(asc(poolListen.day), asc(track.title));
  return { ...row, heard };
}

export type LeavePoolResult =
  { ok: true; accountDeleted: boolean } | { ok: false; code: "sign_in_again" };

/**
 * Deletes the listener side at once. The account goes with it when it has
 * nothing else; an artist's account, music and contacts stay.
 */
export async function leavePool(input: {
  userId: string;
  signedInAt: Date;
  now?: Date;
}): Promise<LeavePoolResult> {
  const now = input.now ?? new Date();
  if (now.getTime() - input.signedInAt.getTime() > FRESH_SESSION_MS) {
    return { ok: false, code: "sign_in_again" };
  }
  return db().transaction(async (tx) => {
    // A new workspace needs this row, so none can be added in between.
    await tx.select({ id: user.id }).from(user).where(eq(user.id, input.userId)).for("update");
    const [membership] = await tx
      .select({ workspaceId: workspaceMember.workspaceId })
      .from(workspaceMember)
      .where(eq(workspaceMember.userId, input.userId))
      .limit(1);
    if (membership) {
      await tx.delete(listenerProfile).where(eq(listenerProfile.userId, input.userId));
    } else {
      await tx.delete(user).where(eq(user.id, input.userId));
    }
    return { ok: true, accountDeleted: !membership };
  });
}
