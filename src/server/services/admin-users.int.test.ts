import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { db } from "@/server/db/client";
import { adminAuditEvent, user } from "@/server/db/schema";
import { grantAdmin } from "./admin-users";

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
