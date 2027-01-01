import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import { createSubscription, createTrack, createWorkspace } from "@tests/integration/fixtures";
import { createPushDevice } from "@tests/support/push-device";
import type { Auth } from "@/server/auth/auth";
import { db } from "@/server/db/client";
import {
  adminAuditEvent,
  session,
  trackAudio,
  user,
  workspace,
  workspaceMember,
} from "@/server/db/schema";
import { activeGrant } from "@/server/repositories/billing";
import { turnOnDevice } from "./phone-devices";

// Open sign-up without a mailer, for this file only, so a new account can
// sign in straight away.
Object.assign(process.env, { ALLOW_SIGNUP: "true" });
const globalForAuth = globalThis as unknown as { linktrackAuth?: Auth };
delete globalForAuth.linktrackAuth;
const { getAuth } = await import("@/server/auth/auth");
const {
  getUserForAdminWithPlan,
  givePlan,
  grantAdmin,
  listUsersWithPlans,
  removeGivenPlan,
  signOutEverywhere,
  suspendUser,
  unsuspendUser,
} = await import("./admin-users");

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
    expect(await getUserForAdminWithPlan(artist.id)).toMatchObject({
      activeSessions: before,
      canBeSignedOut: true,
      lastSignInAt: expect.any(Date),
    });

    expect(await signOutEverywhere({ actorUserId: admin.id, userId: artist.id })).toEqual({
      ok: true,
      sessionsRevoked: before,
    });
    expect(await sessionCount(artist.id)).toBe(0);
    expect((await auditFor(artist.id)).map((event) => event.action)).toEqual(["user_signed_out"]);
  });

  it("can do so as long as a device gets notifications, also after every sign-in ran out", async () => {
    const admin = await createUser();
    const artist = await createUser();
    const canBeSignedOut = async () => (await getUserForAdminWithPlan(artist.id))?.canBeSignedOut;
    expect(await canBeSignedOut()).toBe(false);
    const [phone] = await db()
      .insert(session)
      .values({ userId: artist.id, token: randomUUID(), expiresAt: new Date(Date.now() - 1000) })
      .returning({ id: session.id });
    expect(await canBeSignedOut()).toBe(false);
    await turnOnDevice(
      { userId: artist.id, sessionId: phone!.id },
      { endpoint: `https://web.push.apple.com/${randomUUID()}`, ...createPushDevice().keys },
    );
    expect(await canBeSignedOut()).toBe(true);
    await signOutEverywhere({ actorUserId: admin.id, userId: artist.id });
    expect(await canBeSignedOut()).toBe(false);
  });
});

describe("given plans", () => {
  const GB = 1024 ** 3;

  async function artistWithWorkspace() {
    const artist = await createUser();
    const workspaceId = await createWorkspace();
    await db().insert(workspaceMember).values({ workspaceId, userId: artist.id, role: "owner" });
    return { ...artist, workspaceId };
  }

  async function rowOf(email: string, billing?: boolean) {
    const { rows } = await listUsersWithPlans({ query: email, page: 1 }, new Date(), billing);
    expect(rows).toHaveLength(1);
    return rows[0];
  }

  it("gives a plan with its reason in the log, and takes it back", async () => {
    const admin = await createUser();
    const artist = await artistWithWorkspace();
    const endsAt = new Date(Date.now() + 30 * 86_400_000);

    expect(
      await givePlan({
        actorUserId: admin.id,
        userId: artist.id,
        plan: "pro",
        endsAt,
        note: "Beta tester",
      }),
    ).toEqual({ ok: true });
    expect(await activeGrant(artist.workspaceId)).toEqual({
      plan: "pro",
      endsAt,
      note: "Beta tester",
    });
    expect(await removeGivenPlan({ actorUserId: admin.id, userId: artist.id })).toEqual({
      ok: true,
    });
    expect(await activeGrant(artist.workspaceId)).toBeNull();
    expect(await removeGivenPlan({ actorUserId: admin.id, userId: artist.id })).toEqual({
      ok: false,
      code: "no_grant",
    });

    const events = await db()
      .select({
        action: adminAuditEvent.action,
        note: adminAuditEvent.note,
        actor: adminAuditEvent.actorUserId,
        details: adminAuditEvent.details,
      })
      .from(adminAuditEvent)
      .where(eq(adminAuditEvent.targetId, artist.id))
      .orderBy(adminAuditEvent.createdAt);
    expect(events).toEqual([
      {
        action: "plan_granted",
        note: "Beta tester",
        actor: admin.id,
        details: {
          plan: "pro",
          workspaceId: artist.workspaceId,
          endsAt: endsAt.toISOString(),
        },
      },
      {
        action: "plan_grant_revoked",
        note: null,
        actor: admin.id,
        details: { plan: "pro", workspaceId: artist.workspaceId },
      },
    ]);
  });

  it("refuses an unknown account and one without a workspace, and logs nothing", async () => {
    const admin = await createUser();
    const loner = await createUser();
    const plan = { actorUserId: admin.id, plan: "max", endsAt: null, note: "Friend" } as const;
    expect(await givePlan({ ...plan, userId: randomUUID() })).toEqual({
      ok: false,
      code: "not_found",
    });
    expect(await givePlan({ ...plan, userId: loner.id })).toEqual({
      ok: false,
      code: "no_workspace",
    });
    expect(await auditFor(loner.id)).toEqual([]);
  });

  it("shows every account as unlimited while plans are off, with the given plan beside it", async () => {
    const admin = await createUser();
    const artist = await artistWithWorkspace();
    expect(await rowOf(artist.email)).toMatchObject({
      workspacePlan: {
        plan: "unlimited",
        source: "unlimited",
        grant: null,
        storageLimitBytes: GB,
        overLimit: false,
      },
    });
    await givePlan({
      actorUserId: admin.id,
      userId: artist.id,
      plan: "max",
      endsAt: null,
      note: "Friend",
    });
    const expected = {
      plan: "unlimited",
      grant: { plan: "max", endsAt: null },
      storageLimitBytes: GB,
    };
    expect((await rowOf(artist.email))?.workspacePlan).toMatchObject(expected);
    expect((await getUserForAdminWithPlan(artist.id))?.workspacePlan).toMatchObject(expected);
  });

  it("shows each plan and where it came from once plans are on", async () => {
    const admin = await createUser();
    const artist = await artistWithWorkspace();
    expect((await rowOf(artist.email, true))?.workspacePlan).toMatchObject({
      plan: "basic",
      source: "basic",
    });
    await createSubscription(artist.workspaceId, { plan: "pro", status: "active" });
    expect((await rowOf(artist.email, true))?.workspacePlan).toMatchObject({
      plan: "pro",
      source: "paid",
      storageLimitBytes: 10 * GB,
    });
    await givePlan({
      actorUserId: admin.id,
      userId: artist.id,
      plan: "max",
      endsAt: null,
      note: "Friend",
    });
    expect((await rowOf(artist.email, true))?.workspacePlan).toMatchObject({
      plan: "max",
      source: "given",
      storageLimitBytes: 50 * GB,
    });
  });

  it("marks a workspace that stores more than its limit", async () => {
    const artist = await artistWithWorkspace();
    await db()
      .insert(trackAudio)
      .values({
        workspaceId: artist.workspaceId,
        trackId: await createTrack(artist.workspaceId),
        storageKey: `${artist.workspaceId}/${randomUUID()}.wav`,
        originalName: "long-set.wav",
        contentType: "audio/wav",
        sizeBytes: GB + 1,
      });
    expect((await rowOf(artist.email))?.workspacePlan?.overLimit).toBe(true);
  });

  it("lists an account whose workspace is gone", async () => {
    const artist = await artistWithWorkspace();
    await db().delete(workspace).where(eq(workspace.id, artist.workspaceId));
    expect((await rowOf(artist.email))?.workspacePlan).toBeNull();
  });
});
