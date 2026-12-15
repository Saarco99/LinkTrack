import { and, eq, sql } from "drizzle-orm";
import { generatePassword, hashPassword } from "@/server/auth/password";
import { db, type Database } from "@/server/db/client";
import { account, auditLog, session, twoFactor, user, workspaceMember } from "@/server/db/schema";

/** Better Auth's provider id for email-and-password accounts. */
const CREDENTIAL_PROVIDER_ID = "credential";

export type PasswordResetFailure =
  | "user_not_found"
  /** Two users differ only in letter case. Better Auth lowercases emails, so
   * this only happens after manual database edits; guessing could reset the
   * wrong account. */
  | "ambiguous_email"
  /** The user has no email-and-password sign-in to reset. */
  | "no_password_account";

/** `kept`: 2FA stays on and is still asked for at sign-in. */
export type TwoFactorOutcome = "kept" | "disabled" | "not_enabled";

export type PasswordResetResult =
  | {
      ok: true;
      userId: string;
      /** Shown to the owner once. Never stored, never logged. */
      password: string;
      sessionsRevoked: number;
      twoFactor: TwoFactorOutcome;
      workspaces: number;
    }
  | { ok: false; code: PasswordResetFailure };

/**
 * Sets a new random password for the user with this email (any letter case)
 * and signs out every session. With `disableTwoFactor`, also removes the TOTP
 * secret and backup codes, for an owner who lost both. Every write happens in
 * one transaction, together with an audit entry in each of the user's
 * workspaces.
 */
export async function resetPassword(
  input: { email: string; disableTwoFactor: boolean },
  options: { database?: Database; hashPassword?: (password: string) => Promise<string> } = {},
): Promise<PasswordResetResult> {
  const database = options.database ?? db();
  const hash = options.hashPassword ?? hashPassword;
  const email = input.email.trim().toLowerCase();

  return database.transaction(async (tx): Promise<PasswordResetResult> => {
    // FOR UPDATE keeps the 2FA state read here valid until the commit.
    const [match, sameEmail] = await tx
      .select({ id: user.id, twoFactorEnabled: user.twoFactorEnabled })
      .from(user)
      .where(sql`lower(${user.email}) = ${email}`)
      .limit(2)
      .for("update");
    if (!match) return { ok: false, code: "user_not_found" };
    if (sameEmail) return { ok: false, code: "ambiguous_email" };

    const password = generatePassword();
    const updated = await tx
      .update(account)
      .set({ password: await hash(password) })
      .where(and(eq(account.userId, match.id), eq(account.providerId, CREDENTIAL_PROVIDER_ID)))
      .returning({ id: account.id });
    // Nothing has been written yet, so returning commits no change.
    if (updated.length === 0) return { ok: false, code: "no_password_account" };

    const revoked = await tx
      .delete(session)
      .where(eq(session.userId, match.id))
      .returning({ id: session.id });

    if (input.disableTwoFactor) {
      await tx.delete(twoFactor).where(eq(twoFactor.userId, match.id));
      await tx.update(user).set({ twoFactorEnabled: false }).where(eq(user.id, match.id));
    }
    const twoFactorOutcome: TwoFactorOutcome =
      match.twoFactorEnabled !== true
        ? "not_enabled"
        : input.disableTwoFactor
          ? "disabled"
          : "kept";

    const memberships = await tx
      .select({ workspaceId: workspaceMember.workspaceId })
      .from(workspaceMember)
      .where(eq(workspaceMember.userId, match.id));
    if (memberships.length > 0) {
      await tx.insert(auditLog).values(
        memberships.map(({ workspaceId }) => ({
          workspaceId,
          actorKind: "system" as const,
          action: "auth.password_reset",
          entity: "user",
          entityId: match.id,
          meta: { twoFactorDisabled: twoFactorOutcome === "disabled" },
        })),
      );
    }

    return {
      ok: true,
      userId: match.id,
      password,
      sessionsRevoked: revoked.length,
      twoFactor: twoFactorOutcome,
      workspaces: memberships.length,
    };
  });
}
