import "server-only";
import { eq, sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import { session, user } from "@/server/db/schema";
import { PLATFORM_ADMIN_ROLE } from "@/server/domain/admin-access";
import type { GivenPlanId } from "@/server/domain/plans";
import { recordAdminAudit } from "@/server/repositories/admin-audit";
import {
  getUserForAdmin,
  searchUsers,
  type AdminUserDetail,
  type AdminUserRow,
} from "@/server/repositories/admin-users";
import { grantPlan, revokeGrant } from "@/server/repositories/billing";
import { stopBilling } from "./billing";
import { listWorkspacePlans, type WorkspacePlan } from "./plans";
import { getActiveMembership } from "./workspaces";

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
  const result = await db().transaction(async (tx): Promise<SuspendResult> => {
    const [target] = await tx
      .select({ suspendedAt: user.suspendedAt })
      .from(user)
      .where(eq(user.id, input.userId))
      .for("update");
    if (!target) return { ok: false, code: "not_found" };
    if (target.suspendedAt) return { ok: false, code: "already" };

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
    return { ok: true };
  });
  if (result.ok) await stopPaying(input);
  return result;
}

/**
 * Someone who cannot sign in should not keep paying. It runs after the
 * suspension, which stands even when the payment company does not answer; the
 * account's page then says that the plan still runs.
 */
async function stopPaying(input: { actorUserId: string; userId: string }): Promise<void> {
  const membership = await getActiveMembership(input.userId);
  if (!membership || (await stopBilling(membership.workspaceId))) return;
  await recordAdminAudit({
    actorUserId: input.actorUserId,
    action: "billing_cancel_failed",
    targetType: "user",
    targetId: input.userId,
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

export interface AdminWorkspacePlan extends WorkspacePlan {
  /** Stores more than the limit: new uploads are refused, everything stored keeps working. */
  overLimit: boolean;
}

/** Null when the account has no workspace. */
type WithPlan<Row> = Row & { workspacePlan: AdminWorkspacePlan | null };

async function withPlans<Row extends AdminUserRow>(
  rows: Row[],
  now?: Date,
  billing?: boolean,
): Promise<WithPlan<Row>[]> {
  const ids = rows.flatMap((row) => (row.workspaceId === null ? [] : [row.workspaceId]));
  const plans = await listWorkspacePlans(ids, now, billing);
  return rows.map((row) => {
    const plan = row.workspaceId === null ? undefined : plans.get(row.workspaceId);
    if (!plan) return { ...row, workspacePlan: null };
    const limit = plan.storageLimitBytes;
    const overLimit = limit !== null && row.storageBytes > limit;
    return { ...row, workspacePlan: { ...plan, overLimit } };
  });
}

export async function listUsersWithPlans(
  input: { query?: string; page: number },
  now?: Date,
  billing?: boolean,
): Promise<{ rows: WithPlan<AdminUserRow>[]; hasMore: boolean }> {
  const { rows, hasMore } = await searchUsers(input);
  return { rows: await withPlans(rows, now, billing), hasMore };
}

export async function getUserForAdminWithPlan(
  userId: string,
): Promise<WithPlan<AdminUserDetail> | null> {
  const row = await getUserForAdmin(userId);
  if (!row) return null;
  const [detail] = await withPlans([row]);
  return detail ?? null;
}

type NoWorkspace = { ok: false; code: "not_found" | "no_workspace" };

async function workspaceOf(
  userId: string,
): Promise<{ ok: true; workspaceId: string } | NoWorkspace> {
  const membership = await getActiveMembership(userId);
  if (membership) return { ok: true, workspaceId: membership.workspaceId };
  const [account] = await db().select({ id: user.id }).from(user).where(eq(user.id, userId));
  return { ok: false, code: account ? "no_workspace" : "not_found" };
}

/** Gives the account's workspace a plan, in place of one given earlier. */
export async function givePlan(input: {
  actorUserId: string;
  userId: string;
  plan: GivenPlanId;
  endsAt: Date | null;
  note: string;
}): Promise<{ ok: true } | NoWorkspace> {
  const target = await workspaceOf(input.userId);
  if (!target.ok) return target;
  const { workspaceId } = target;
  const { plan, endsAt, note, actorUserId } = input;
  return db().transaction(async (tx) => {
    if (!(await grantPlan({ workspaceId, plan, endsAt, note, grantedBy: actorUserId }, tx))) {
      return { ok: false, code: "no_workspace" } as const;
    }
    await recordAdminAudit(
      {
        actorUserId,
        action: "plan_granted",
        targetType: "user",
        targetId: input.userId,
        note,
        details: { plan, workspaceId, ...(endsAt ? { endsAt: endsAt.toISOString() } : {}) },
      },
      tx,
    );
    return { ok: true } as const;
  });
}

export async function removeGivenPlan(input: {
  actorUserId: string;
  userId: string;
}): Promise<{ ok: true } | NoWorkspace | { ok: false; code: "no_grant" }> {
  const target = await workspaceOf(input.userId);
  if (!target.ok) return target;
  const { workspaceId } = target;
  return db().transaction(async (tx) => {
    const revoked = await revokeGrant(workspaceId, tx);
    if (!revoked) return { ok: false, code: "no_grant" } as const;
    await recordAdminAudit(
      {
        actorUserId: input.actorUserId,
        action: "plan_grant_revoked",
        targetType: "user",
        targetId: input.userId,
        details: { plan: revoked.plan, workspaceId },
      },
      tx,
    );
    return { ok: true } as const;
  });
}
