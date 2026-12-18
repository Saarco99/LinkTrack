import "server-only";
import { eq, sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import { session, user } from "@/server/db/schema";
import { PLATFORM_ADMIN_ROLE } from "@/server/domain/admin-access";
import { recordAdminAudit } from "@/server/repositories/admin-audit";

export type GrantAdminResult =
  { ok: true; changed: boolean } | { ok: false; code: "user_not_found" | "ambiguous_email" };

/**
 * Grants or revokes the platform admin role. Only the server command line
 * calls this: no screen can make an admin, so a stolen admin session cannot
 * create more.
 */
export async function grantAdmin(input: {
  email: string;
  revoke: boolean;
}): Promise<GrantAdminResult> {
  const email = input.email.trim().toLowerCase();
  return db().transaction(async (tx) => {
    const [match, sameEmail] = await tx
      .select({ id: user.id, platformRole: user.platformRole })
      .from(user)
      .where(sql`lower(${user.email}) = ${email}`)
      .limit(2)
      .for("update");
    if (!match) return { ok: false, code: "user_not_found" } as const;
    // Two accounts differing only in letter case: guessing could promote the wrong one.
    if (sameEmail) return { ok: false, code: "ambiguous_email" } as const;

    const role = input.revoke ? null : PLATFORM_ADMIN_ROLE;
    if (match.platformRole === role) return { ok: true, changed: false } as const;

    await tx.update(user).set({ platformRole: role }).where(eq(user.id, match.id));
    await recordAdminAudit(
      {
        actorUserId: null,
        action: input.revoke ? "admin_revoked" : "admin_granted",
        targetType: "user",
        targetId: match.id,
        note: "cli",
      },
      tx,
    );
    return { ok: true, changed: true } as const;
  });
}

export type SuspendResult = { ok: true } | { ok: false; code: "not_found" | "self" | "already" };

/**
 * Suspends an account: it is signed out everywhere, cannot sign in again,
 * and its workspace's queued email waits (paused, never failed or lost).
 * Listening links it already sent keep working, so recipients are not
 * affected.
 */
export async function suspendUser(input: {
  actorUserId: string;
  userId: string;
  reason: string;
}): Promise<SuspendResult> {
  if (input.actorUserId === input.userId) return { ok: false, code: "self" };
  return db().transaction(async (tx) => {
    const [target] = await tx
      .select({ suspendedAt: user.suspendedAt })
      .from(user)
      .where(eq(user.id, input.userId))
      .for("update");
    if (!target) return { ok: false, code: "not_found" } as const;
    if (target.suspendedAt) return { ok: false, code: "already" } as const;

    await tx
      .update(user)
      .set({ suspendedAt: new Date(), suspendReason: input.reason })
      .where(eq(user.id, input.userId));
    await tx.delete(session).where(eq(session.userId, input.userId));
    await recordAdminAudit(
      {
        actorUserId: input.actorUserId,
        action: "user_suspended",
        targetType: "user",
        targetId: input.userId,
        note: input.reason,
      },
      tx,
    );
    return { ok: true } as const;
  });
}

export async function unsuspendUser(input: {
  actorUserId: string;
  userId: string;
}): Promise<{ ok: true } | { ok: false; code: "not_found" | "not_suspended" }> {
  return db().transaction(async (tx) => {
    const [target] = await tx
      .select({ suspendedAt: user.suspendedAt })
      .from(user)
      .where(eq(user.id, input.userId))
      .for("update");
    if (!target) return { ok: false, code: "not_found" } as const;
    if (!target.suspendedAt) return { ok: false, code: "not_suspended" } as const;

    await tx
      .update(user)
      .set({ suspendedAt: null, suspendReason: null })
      .where(eq(user.id, input.userId));
    await recordAdminAudit(
      {
        actorUserId: input.actorUserId,
        action: "user_unsuspended",
        targetType: "user",
        targetId: input.userId,
      },
      tx,
    );
    return { ok: true } as const;
  });
}

export async function signOutEverywhere(input: {
  actorUserId: string;
  userId: string;
}): Promise<{ ok: true; sessionsRevoked: number } | { ok: false; code: "not_found" }> {
  return db().transaction(async (tx) => {
    const [target] = await tx.select({ id: user.id }).from(user).where(eq(user.id, input.userId));
    if (!target) return { ok: false, code: "not_found" } as const;
    const revoked = await tx
      .delete(session)
      .where(eq(session.userId, input.userId))
      .returning({ id: session.id });
    await recordAdminAudit(
      {
        actorUserId: input.actorUserId,
        action: "user_signed_out",
        targetType: "user",
        targetId: input.userId,
        details: { sessionsRevoked: revoked.length },
      },
      tx,
    );
    return { ok: true, sessionsRevoked: revoked.length } as const;
  });
}
