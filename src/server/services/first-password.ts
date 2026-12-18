import "server-only";
import { and, eq, isNotNull } from "drizzle-orm";
import { hashPassword } from "@/server/auth/password";
import { db } from "@/server/db/client";
import { account, auditLog, user, workspaceMember } from "@/server/db/schema";

/** Better Auth's provider id for email-and-password accounts. */
const CREDENTIAL_PROVIDER_ID = "credential";

/**
 * A password outlives the session that sets it, so an old session (a borrowed
 * computer, say) may not create one. Better Auth's own default for "fresh".
 */
const FRESH_SESSION_MS = 24 * 60 * 60 * 1000;

export type FirstPasswordResult =
  { ok: true } | { ok: false; code: "already_set" | "sign_in_again" };

/** False for someone who signed up with Google and never chose a password. */
export async function hasPassword(userId: string): Promise<boolean> {
  const [row] = await db()
    .select({ id: account.id })
    .from(account)
    .where(
      and(
        eq(account.userId, userId),
        eq(account.providerId, CREDENTIAL_PROVIDER_ID),
        isNotNull(account.password),
      ),
    )
    .limit(1);
  return row !== undefined;
}

/**
 * Adds a password to an account that has none, so it can turn on two-factor
 * sign-in: Google sign-in is refused once that is on (auth/google.ts), and
 * without a password the artist would be locked out. Never changes an
 * existing password; that needs the old one or a reset link.
 */
export async function createFirstPassword(input: {
  userId: string;
  password: string;
  signedInAt: Date;
  now?: Date;
}): Promise<FirstPasswordResult> {
  const now = input.now ?? new Date();
  if (now.getTime() - input.signedInAt.getTime() > FRESH_SESSION_MS) {
    return { ok: false, code: "sign_in_again" };
  }
  if (await hasPassword(input.userId)) return { ok: false, code: "already_set" };
  const password = await hashPassword(input.password);

  return db().transaction(async (tx): Promise<FirstPasswordResult> => {
    // The lock makes two submits at once take turns, so the second sees the first.
    await tx.select({ id: user.id }).from(user).where(eq(user.id, input.userId)).for("update");
    const [existing] = await tx
      .select({ id: account.id, password: account.password })
      .from(account)
      .where(and(eq(account.userId, input.userId), eq(account.providerId, CREDENTIAL_PROVIDER_ID)));
    if (existing?.password) return { ok: false, code: "already_set" };
    if (existing) {
      await tx.update(account).set({ password }).where(eq(account.id, existing.id));
    } else {
      await tx.insert(account).values({
        userId: input.userId,
        accountId: input.userId,
        providerId: CREDENTIAL_PROVIDER_ID,
        password,
      });
    }
    const memberships = await tx
      .select({ workspaceId: workspaceMember.workspaceId })
      .from(workspaceMember)
      .where(eq(workspaceMember.userId, input.userId));
    if (memberships.length > 0) {
      await tx.insert(auditLog).values(
        memberships.map(({ workspaceId }) => ({
          workspaceId,
          actorKind: "user" as const,
          actorUserId: input.userId,
          action: "auth.password_created",
          entity: "user",
          entityId: input.userId,
        })),
      );
    }
    return { ok: true };
  });
}
