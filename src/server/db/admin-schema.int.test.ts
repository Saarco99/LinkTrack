import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import type { Auth } from "@/server/auth/auth";
import { db } from "./client";
import { adminAuditEvent, user } from "./schema";

// Open sign-up without a mailer, for this file only, so a new account gets a
// session straight away.
Object.assign(process.env, { ALLOW_SIGNUP: "true" });
const globalForAuth = globalThis as unknown as { linktrackAuth?: Auth };
delete globalForAuth.linktrackAuth;
const { getAuth } = await import("@/server/auth/auth");

vi.setConfig({ testTimeout: 30_000 });

const appendOnly = {
  cause: expect.objectContaining({ message: "admin_audit_event is append-only" }),
};

describe("admin audit log", () => {
  it("refuses to update or delete an audit event", async () => {
    const [row] = await db()
      .insert(adminAuditEvent)
      .values({ action: "admin_granted", targetType: "user", targetId: randomUUID(), note: "cli" })
      .returning({ id: adminAuditEvent.id });
    if (!row) throw new Error("insert returned nothing");

    await expect(
      db().update(adminAuditEvent).set({ note: "edited" }).where(eq(adminAuditEvent.id, row.id)),
    ).rejects.toMatchObject(appendOnly);
    await expect(
      db().delete(adminAuditEvent).where(eq(adminAuditEvent.id, row.id)),
    ).rejects.toMatchObject(appendOnly);
  });

  it("keeps the event, without its actor, when the admin's account is deleted", async () => {
    const [admin] = await db()
      .insert(user)
      .values({ name: "Ada Admin", email: `admin-${randomUUID()}@example.com` })
      .returning({ id: user.id });
    if (!admin) throw new Error("insert returned nothing");
    const [row] = await db()
      .insert(adminAuditEvent)
      .values({ actorUserId: admin.id, action: "user_suspended", targetType: "user" })
      .returning({ id: adminAuditEvent.id });
    if (!row) throw new Error("insert returned nothing");

    await db().delete(user).where(eq(user.id, admin.id));

    const [kept] = await db()
      .select({ actorUserId: adminAuditEvent.actorUserId, action: adminAuditEvent.action })
      .from(adminAuditEvent)
      .where(eq(adminAuditEvent.id, row.id));
    expect(kept).toEqual({ actorUserId: null, action: "user_suspended" });
  });
});

describe("platform role", () => {
  it("ignores platformRole sent to the update-user endpoint", async () => {
    const email = `artist-${randomUUID()}@example.com`;
    const signUp = await getAuth().api.signUpEmail({
      body: { name: "Nova Lights", email, password: "correct horse battery staple" },
      returnHeaders: true,
    });
    const cookie = signUp.headers
      .getSetCookie()
      .map((line) => line.split(";")[0])
      .join("; ");
    if (!cookie) throw new Error("sign-up set no session cookie");

    await getAuth()
      .api.updateUser({
        // Deliberately outside the declared fields: the endpoint must drop it.
        body: { name: "Changed", platformRole: "admin" } as { name: string },
        headers: new Headers({ cookie }),
      })
      .catch(() => undefined);

    const [stored] = await db()
      .select({ platformRole: user.platformRole })
      .from(user)
      .where(eq(user.email, email));
    expect(stored?.platformRole).toBeNull();
  });
});
