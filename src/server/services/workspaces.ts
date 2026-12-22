import { and, count, eq } from "drizzle-orm";
import { db } from "@/server/db/client";
import { user, workspace, workspaceMember, type WorkspaceRole } from "@/server/db/schema";
import { env } from "@/lib/env";
import { isDisposableEmail } from "@/server/domain/disposable-email";
import { decideSignUp, defaultWorkspaceName, type SignUpDecision } from "@/server/domain/signup";
import { accountCap } from "./licence";
import { plansEnabled } from "./plans";

export async function countUsers(): Promise<number> {
  const [row] = await db().select({ value: count() }).from(user);
  return row?.value ?? 0;
}

/**
 * Whether a new account may be created right now (see `decideSignUp`); with
 * `email`, whether that address may.
 */
export async function currentSignUpDecision(email?: string): Promise<SignUpDecision> {
  const config = env();
  return decideSignUp({
    existingUserCount: await countUsers(),
    allowSignup: config.ALLOW_SIGNUP,
    ownerEmail: config.OWNER_EMAIL,
    email,
    accountCap: accountCap(),
  });
}

/**
 * Throwaway addresses would give anyone as many free accounts as they like.
 * Without plans an account is worth nothing extra, so any address may join.
 */
export function refusesDisposableEmail(email: string): boolean {
  return plansEnabled() && isDisposableEmail(email);
}

export async function createOwnedWorkspace(input: { userId: string; userName: string }) {
  return db().transaction(async (tx) => {
    const [created] = await tx
      .insert(workspace)
      .values({ name: defaultWorkspaceName(input.userName) })
      .returning({ id: workspace.id });
    if (!created) throw new Error("workspace insert returned no row");
    await tx
      .insert(workspaceMember)
      .values({ workspaceId: created.id, userId: input.userId, role: "owner" });
    return created;
  });
}

export interface Membership {
  workspaceId: string;
  workspaceName: string;
  role: WorkspaceRole;
}

export async function isWorkspaceMember(workspaceId: string, userId: string): Promise<boolean> {
  const [row] = await db()
    .select({ userId: workspaceMember.userId })
    .from(workspaceMember)
    .where(and(eq(workspaceMember.workspaceId, workspaceId), eq(workspaceMember.userId, userId)));
  return row !== undefined;
}

/**
 * Users have exactly one workspace until label mode adds a workspace switcher,
 * so the oldest membership is the active one.
 */
export async function getActiveMembership(userId: string): Promise<Membership | null> {
  const [row] = await db()
    .select({
      workspaceId: workspace.id,
      workspaceName: workspace.name,
      role: workspaceMember.role,
    })
    .from(workspaceMember)
    .innerJoin(workspace, eq(workspace.id, workspaceMember.workspaceId))
    .where(eq(workspaceMember.userId, userId))
    .orderBy(workspaceMember.createdAt)
    .limit(1);
  return row ?? null;
}
