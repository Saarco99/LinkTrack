import { and, count, eq, ne, sql } from "drizzle-orm";
import { createTranslator } from "use-intl/core";
import { defaultLocale } from "@/i18n/config";
import messages from "@/i18n/messages/en.json";
import { starterTemplates } from "@/i18n/start-texts";
import { db, type Database } from "@/server/db/client";
import {
  artistProfile,
  messageTemplate,
  user,
  workspace,
  workspaceMember,
  type WorkspaceRole,
} from "@/server/db/schema";
import { env } from "@/lib/env";
import { artistNameLimit } from "@/server/domain/artist-profile";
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

type SignUpRefusal = Extract<SignUpDecision, { allowed: false }>["reason"];

/**
 * The second half of the sign-up check, run once the new account is saved.
 * `currentSignUpDecision` runs before Better Auth saves it, without a lock (its
 * hook cannot share Better Auth's transaction), so sign-ups at the same moment
 * could all pass it and fill a personal copy or a licence's limit several
 * times over. Here each new account takes one lock and counts the others; when
 * they already fill the copy, the new account is removed (its sign-in methods
 * and sessions go with it) and the reason returned. Each check sees every
 * account saved before it, so no more than the limit are ever kept.
 */
export async function removeNewAccountOverLimit(newUser: {
  id: string;
  email: string;
}): Promise<SignUpRefusal | null> {
  const config = env();
  return db().transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('linktrack.sign-up'))`);
    const [others] = await tx.select({ value: count() }).from(user).where(ne(user.id, newUser.id));
    const decision = decideSignUp({
      existingUserCount: others?.value ?? 0,
      allowSignup: config.ALLOW_SIGNUP,
      ownerEmail: config.OWNER_EMAIL,
      email: newUser.email,
      accountCap: accountCap(),
    });
    if (decision.allowed) return null;
    await tx.delete(user).where(eq(user.id, newUser.id));
    return decision.reason;
  });
}

/** Whether the account is still there; one that lost a sign-up race is not. */
export async function userExists(userId: string): Promise<boolean> {
  const [row] = await db().select({ id: user.id }).from(user).where(eq(user.id, userId));
  return row !== undefined;
}

/**
 * Throwaway addresses would give anyone as many free accounts as they like.
 * Without plans an artist's account is worth nothing extra, so any address may
 * join. A listener's always is: each one counts in the pool.
 */
export function refusesDisposableEmail(email: string, listener = false): boolean {
  return (listener || plansEnabled()) && isDisposableEmail(email);
}

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

interface NewOwner {
  userId: string;
  userName: string;
  /** Checked already; without one the workspace starts as "not chosen" (UTC). */
  timeZone?: string;
}

export async function createOwnedWorkspace(input: NewOwner) {
  return db().transaction((tx) => insertOwnedWorkspace(tx, input));
}

async function insertOwnedWorkspace(tx: Transaction, input: NewOwner) {
  const [created] = await tx
    .insert(workspace)
    .values({ name: defaultWorkspaceName(input.userName), timezone: input.timeZone })
    .returning({ id: workspace.id });
  if (!created) throw new Error("workspace insert returned no row");
  await tx
    .insert(workspaceMember)
    .values({ workspaceId: created.id, userId: input.userId, role: "owner" });
  // The name on every page they send, until they change it in Profile.
  const displayName = input.userName.trim().slice(0, artistNameLimit);
  if (displayName) {
    await tx.insert(artistProfile).values({ workspaceId: created.id, displayName });
  }
  // Theirs to change or delete; nothing puts them back.
  const starters = starterTemplates(
    createTranslator({
      locale: defaultLocale,
      messages,
      namespace: "campaigns.message.starts",
    }),
  );
  await tx
    .insert(messageTemplate)
    .values(starters.map((starter) => ({ workspaceId: created.id, ...starter })));
  return created;
}

export type StartArtistSideResult =
  { ok: true } | { ok: false; code: "signup_closed" | "account_gone" };

/**
 * Gives a listener's account a workspace of its own (ADR-0007). The account
 * counts towards a licence's limit already, so only a closed sign-up refuses.
 * An account that has a workspace keeps the one it has.
 */
export async function startArtistSide(input: NewOwner): Promise<StartArtistSideResult> {
  return db().transaction(async (tx) => {
    // Two presses at the same moment: the second waits, and finds the workspace.
    const [account] = await tx
      .select({ id: user.id })
      .from(user)
      .where(eq(user.id, input.userId))
      .for("update");
    if (!account) return { ok: false, code: "account_gone" };
    const [membership] = await tx
      .select({ workspaceId: workspaceMember.workspaceId })
      .from(workspaceMember)
      .where(eq(workspaceMember.userId, input.userId))
      .limit(1);
    if (membership) return { ok: true };
    if (!env().ALLOW_SIGNUP) return { ok: false, code: "signup_closed" };
    await insertOwnedWorkspace(tx, input);
    return { ok: true };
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
