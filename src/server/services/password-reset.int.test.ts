import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { createWorkspace } from "@tests/integration/fixtures";
import { getAuth } from "@/server/auth/auth";
import { hashPassword, verifyPassword } from "@/server/auth/password";
import { db } from "@/server/db/client";
import { account, auditLog, session, twoFactor, user, workspaceMember } from "@/server/db/schema";
import { resetPassword } from "./password-reset";

// Fictional data only (CLAUDE.md §9).
const OLD_PASSWORD = "correct horse battery staple";

// The failure cases never get as far as signing in, so they skip scrypt.
const fastHash = (password: string) => Promise.resolve(`test:${password}`);

async function createOwner(options: { twoFactor?: boolean; credential?: boolean } = {}) {
  const email = `owner-${randomUUID()}@example.com`;
  const [created] = await db()
    .insert(user)
    .values({ name: "Nova Lights", email, twoFactorEnabled: options.twoFactor ?? false })
    .returning({ id: user.id });
  if (!created) throw new Error("user insert returned no row");
  const userId = created.id;
  if (options.credential ?? true) {
    await db()
      .insert(account)
      .values({
        userId,
        accountId: userId,
        providerId: "credential",
        password: await hashPassword(OLD_PASSWORD),
      });
  }
  if (options.twoFactor) {
    await db()
      .insert(twoFactor)
      .values({ userId, secret: "fixture-secret", backupCodes: "fixture-backup-codes" });
  }
  const workspaceIds = [await createWorkspace("Nova Lights"), await createWorkspace("Side label")];
  await db()
    .insert(workspaceMember)
    .values(workspaceIds.map((workspaceId) => ({ workspaceId, userId, role: "owner" as const })));
  return { userId, email, workspaceIds };
}

async function storedHash(userId: string) {
  const [row] = await db()
    .select({ password: account.password })
    .from(account)
    .where(eq(account.userId, userId));
  if (!row?.password) throw new Error("no credential account");
  return row.password;
}

async function sessionCount(userId: string) {
  return (await db().select({ id: session.id }).from(session).where(eq(session.userId, userId)))
    .length;
}

async function twoFactorState(userId: string) {
  const [row] = await db()
    .select({ enabled: user.twoFactorEnabled })
    .from(user)
    .where(eq(user.id, userId));
  const secrets = await db()
    .select({ id: twoFactor.id })
    .from(twoFactor)
    .where(eq(twoFactor.userId, userId));
  return { enabled: row?.enabled, secrets: secrets.length };
}

async function auditFor(userId: string) {
  return db()
    .select({
      workspaceId: auditLog.workspaceId,
      actorKind: auditLog.actorKind,
      actorUserId: auditLog.actorUserId,
      action: auditLog.action,
      entity: auditLog.entity,
      entityId: auditLog.entityId,
      meta: auditLog.meta,
    })
    .from(auditLog)
    .where(eq(auditLog.entityId, userId));
}

const signIn = (email: string, password: string) =>
  getAuth().api.signInEmail({ body: { email, password } });

describe("resetPassword", () => {
  it("sets a password that Better Auth's sign-in accepts and signs out every session", async () => {
    const owner = await createOwner();
    // Two real sign-ins: the stored hash works, and two devices are signed in.
    await signIn(owner.email, OLD_PASSWORD);
    await signIn(owner.email, OLD_PASSWORD);
    expect(await sessionCount(owner.userId)).toBe(2);

    const result = await resetPassword({
      email: owner.email.toUpperCase(),
      disableTwoFactor: false,
    });
    if (!result.ok) throw new Error(`reset failed: ${result.code}`);
    expect(result).toMatchObject({
      userId: owner.userId,
      sessionsRevoked: 2,
      twoFactor: "not_enabled",
      workspaces: 2,
    });
    expect(result.password).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(await sessionCount(owner.userId)).toBe(0);

    const hash = await storedHash(owner.userId);
    expect(await verifyPassword({ hash, password: OLD_PASSWORD })).toBe(false);
    expect(await verifyPassword({ hash, password: result.password })).toBe(true);

    await expect(signIn(owner.email, OLD_PASSWORD)).rejects.toMatchObject({
      body: { code: "INVALID_EMAIL_OR_PASSWORD" },
    });
    const signedIn = await signIn(owner.email, result.password);
    expect(signedIn).toMatchObject({ user: { id: owner.userId } });

    const audit = await auditFor(owner.userId);
    expect(audit).toHaveLength(2);
    expect(audit.map((row) => row.workspaceId).sort()).toEqual([...owner.workspaceIds].sort());
    for (const row of audit) {
      expect(row).toMatchObject({
        actorKind: "system",
        actorUserId: null,
        action: "auth.password_reset",
        entity: "user",
        meta: { twoFactorDisabled: false },
      });
    }
  });

  it("keeps two-factor authentication on without the flag", async () => {
    const owner = await createOwner({ twoFactor: true });

    const result = await resetPassword({ email: owner.email, disableTwoFactor: false });
    if (!result.ok) throw new Error(`reset failed: ${result.code}`);
    expect(result.twoFactor).toBe("kept");
    expect(await twoFactorState(owner.userId)).toEqual({ enabled: true, secrets: 1 });
    expect(await signIn(owner.email, result.password)).toMatchObject({ twoFactorRedirect: true });
    expect((await auditFor(owner.userId)).map((row) => row.meta)).toEqual([
      { twoFactorDisabled: false },
      { twoFactorDisabled: false },
    ]);
  });

  it("turns two-factor authentication off with the flag", async () => {
    const owner = await createOwner({ twoFactor: true });

    const result = await resetPassword({ email: owner.email, disableTwoFactor: true });
    if (!result.ok) throw new Error(`reset failed: ${result.code}`);
    expect(result.twoFactor).toBe("disabled");
    expect(await twoFactorState(owner.userId)).toEqual({ enabled: false, secrets: 0 });
    expect(await signIn(owner.email, result.password)).toMatchObject({
      user: { id: owner.userId },
    });
    expect((await auditFor(owner.userId)).map((row) => row.meta)).toEqual([
      { twoFactorDisabled: true },
      { twoFactorDisabled: true },
    ]);
  });

  it("fails cleanly for an unknown email", async () => {
    const result = await resetPassword(
      { email: "nobody@example.com", disableTwoFactor: true },
      { hashPassword: fastHash },
    );
    expect(result).toEqual({ ok: false, code: "user_not_found" });
  });

  it("changes nothing when the user has no password sign-in", async () => {
    const owner = await createOwner({ credential: false, twoFactor: true });
    await db()
      .insert(session)
      .values({
        userId: owner.userId,
        token: randomUUID(),
        expiresAt: new Date(Date.now() + 60_000),
      });

    const result = await resetPassword(
      { email: owner.email, disableTwoFactor: true },
      { hashPassword: fastHash },
    );
    expect(result).toEqual({ ok: false, code: "no_password_account" });
    expect(await sessionCount(owner.userId)).toBe(1);
    expect(await twoFactorState(owner.userId)).toEqual({ enabled: true, secrets: 1 });
    expect(await auditFor(owner.userId)).toEqual([]);
  });
});
