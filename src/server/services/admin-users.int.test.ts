import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import type { Auth } from "@/server/auth/auth";
import { db } from "@/server/db/client";
import { adminAuditEvent, session, user } from "@/server/db/schema";

// Open sign-up without a mailer, for this file only, so a new account can
// sign in straight away.
Object.assign(process.env, { ALLOW_SIGNUP: "true" });
const globalForAuth = globalThis as unknown as { linktrackAuth?: Auth };
delete globalForAuth.linktrackAuth;
const { getAuth } = await import("@/server/auth/auth");
const { grantAdmin, signOutEverywhere, suspendUser, unsuspendUser } = await import("./admin-users");

vi.setConfig({ testTimeout: 30_000 });
const PASSWORD = "correct horse battery staple";

async function signedUpArtist() {
  const email = `artist-${randomUUID()}@example.com`;
  const result = await getAuth().api.signUpEmail({
    body: { name: "Nova Lights", email, password: PASSWORD },
  });
  return { id: result.user.id, email };
}

async function sessionCount(userId: string) {
  return (await db().select({ id: session.id }).from(session).where(eq(session.userId, userId)))
    .length;
}

async function createUser(email = `artist-${randomUUID()}@example.com`) {
  const [row] = await db()
    .insert(user)
    .values({ name: "Nova Lights", email, emailVerified: true })
    .returning({ id: user.id, email: user.email });
  if (!row) throw new Error("insert returned nothing");
  return row;
}

async function auditFor(userId: string) {
  return db()
    .select({
      action: adminAuditEvent.action,
      note: adminAuditEvent.note,
      actor: adminAuditEvent.actorUserId,
    })
    .from(adminAuditEvent)
    .where(eq(adminAuditEvent.targetId, userId));
}

async function roleOf(userId: string) {
  const [row] = await db()
    .select({ role: user.platformRole })
    .from(user)
    .where(eq(user.id, userId));
  return row?.role;
}

describe("grantAdmin", () => {
  it("grants the role once, matching the email in any letter case, and logs it", async () => {
    const target = await createUser();

    expect(await grantAdmin({ email: target.email.toUpperCase(), revoke: false })).toEqual({
      ok: true,
      changed: true,
    });
    expect(await roleOf(target.id)).toBe("admin");
    expect(await grantAdmin({ email: target.email, revoke: false })).toEqual({
      ok: true,
      changed: false,
    });
    expect(await auditFor(target.id)).toEqual([
      { action: "admin_granted", note: "cli", actor: null },
    ]);
  });

  it("revokes the role and logs it", async () => {
    const target = await createUser();
    await grantAdmin({ email: target.email, revoke: false });

    expect(await grantAdmin({ email: target.email, revoke: true })).toEqual({
      ok: true,
      changed: true,
    });
    expect(await roleOf(target.id)).toBeNull();
    expect((await auditFor(target.id)).map((event) => event.action).sort()).toEqual([
      "admin_granted",
      "admin_revoked",
    ]);
  });

  it("reports an unknown or ambiguous email", async () => {
    expect(
      await grantAdmin({ email: `nobody-${randomUUID()}@example.com`, revoke: false }),
    ).toEqual({
      ok: false,
      code: "user_not_found",
    });
    const local = `twin-${randomUUID()}`;
    await createUser(`${local}@example.com`);
    await createUser(`${local.toUpperCase()}@example.com`);
    expect(await grantAdmin({ email: `${local}@example.com`, revoke: false })).toEqual({
      ok: false,
      code: "ambiguous_email",
    });
  });
});

describe("suspension", () => {
  it("signs the account out everywhere and refuses new sign-ins until unsuspended", async () => {
    const admin = await createUser();
    const artist = await signedUpArtist();
    await getAuth().api.signInEmail({ body: { email: artist.email, password: PASSWORD } });
    expect(await sessionCount(artist.id)).toBeGreaterThan(0);

    expect(
      await suspendUser({ actorUserId: admin.id, userId: artist.id, reason: "Spam reports" }),
    ).toEqual({
      ok: true,
    });
    expect(await sessionCount(artist.id)).toBe(0);
    // Its own code, so the sign-in page can say why (Google sends it back as ?error=).
    await expect(
      getAuth().api.signInEmail({ body: { email: artist.email, password: PASSWORD } }),
    ).rejects.toMatchObject({ body: { code: "ACCOUNT_SUSPENDED" } });
    expect(await sessionCount(artist.id)).toBe(0);
    expect(
      await suspendUser({ actorUserId: admin.id, userId: artist.id, reason: "Again" }),
    ).toEqual({
      ok: false,
      code: "already",
    });

    expect(await unsuspendUser({ actorUserId: admin.id, userId: artist.id })).toEqual({ ok: true });
    await getAuth().api.signInEmail({ body: { email: artist.email, password: PASSWORD } });
    expect(await sessionCount(artist.id)).toBe(1);
    expect(await unsuspendUser({ actorUserId: admin.id, userId: artist.id })).toEqual({
      ok: false,
      code: "not_suspended",
    });

    const events = await db()
      .select({
        action: adminAuditEvent.action,
        note: adminAuditEvent.note,
        actor: adminAuditEvent.actorUserId,
      })
      .from(adminAuditEvent)
      .where(eq(adminAuditEvent.targetId, artist.id))
      .orderBy(adminAuditEvent.createdAt);
    expect(events).toEqual([
      { action: "user_suspended", note: "Spam reports", actor: admin.id },
      { action: "user_unsuspended", note: null, actor: admin.id },
    ]);
  });

  it("refuses to suspend yourself or an unknown account", async () => {
    const admin = await createUser();
    expect(await suspendUser({ actorUserId: admin.id, userId: admin.id, reason: "Oops" })).toEqual({
      ok: false,
      code: "self",
    });
    expect(
      await suspendUser({ actorUserId: admin.id, userId: randomUUID(), reason: "Gone" }),
    ).toEqual({
      ok: false,
      code: "not_found",
    });
  });

  it("signs an account out everywhere on request and logs it", async () => {
    const admin = await createUser();
    const artist = await signedUpArtist();
    await getAuth().api.signInEmail({ body: { email: artist.email, password: PASSWORD } });
    const before = await sessionCount(artist.id);

    expect(await signOutEverywhere({ actorUserId: admin.id, userId: artist.id })).toEqual({
      ok: true,
      sessionsRevoked: before,
    });
    expect(await sessionCount(artist.id)).toBe(0);
    expect((await auditFor(artist.id)).map((event) => event.action)).toEqual(["user_signed_out"]);
  });
});
