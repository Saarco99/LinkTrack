import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { db } from "@/server/db/client";
import { adminAuditEvent, supportTicket, user, workspace } from "@/server/db/schema";
import { TICKETS_PER_ACCOUNT } from "@/server/domain/support-tickets";
import { createWorkspace } from "../../../tests/integration/fixtures";
import {
  createTicket,
  getTicket,
  listOwnTickets,
  listTickets,
  updateTicket,
} from "./support-tickets";

async function createUser(name = "Nova Fixture"): Promise<{ id: string; email: string }> {
  const email = `ticket-${randomUUID()}@example.com`;
  const [row] = await db().insert(user).values({ name, email }).returning({ id: user.id });
  if (!row) throw new Error("insert returned nothing");
  return { id: row.id, email };
}

async function report(workspaceId: string, userId: string, message = "The page froze.") {
  const created = await createTicket({
    workspaceId,
    userId,
    ticket: { message, page: "/campaigns/new" },
    appVersion: "1.2.3",
  });
  if (!created.ok) throw new Error("ticket refused");
  return created.id;
}

async function auditFor(ticketId: string) {
  return db()
    .select({ action: adminAuditEvent.action, details: adminAuditEvent.details })
    .from(adminAuditEvent)
    .where(and(eq(adminAuditEvent.targetType, "ticket"), eq(adminAuditEvent.targetId, ticketId)))
    .orderBy(adminAuditEvent.createdAt);
}

describe("support tickets", () => {
  it("stores a report and shows it to the one who sent it", async () => {
    const workspaceId = await createWorkspace();
    const artist = await createUser();
    const id = await report(workspaceId, artist.id);

    expect(await listOwnTickets(workspaceId, artist.id)).toEqual([
      expect.objectContaining({
        id,
        message: "The page froze.",
        pagePath: "/campaigns/new",
        status: "open",
        reply: null,
      }),
    ]);
    expect(await getTicket(id)).toMatchObject({
      appVersion: "1.2.3",
      userId: artist.id,
      userEmail: artist.email,
    });
  });

  it("never shows one person's reports to someone else", async () => {
    const workspaceId = await createWorkspace();
    const otherWorkspaceId = await createWorkspace("Other artist");
    const artist = await createUser();
    const teammate = await createUser("Second Member");
    await report(workspaceId, artist.id, "Mine");

    expect(await listOwnTickets(workspaceId, teammate.id)).toEqual([]);
    // The right person, the wrong workspace: still nothing.
    expect(await listOwnTickets(otherWorkspaceId, artist.id)).toEqual([]);
  });

  it(`refuses more than ${TICKETS_PER_ACCOUNT.max} reports an hour from one account`, async () => {
    const workspaceId = await createWorkspace();
    const artist = await createUser();
    const other = await createUser();
    const attempts = await Promise.all(
      Array.from({ length: TICKETS_PER_ACCOUNT.max + 2 }, () =>
        createTicket({
          workspaceId,
          userId: artist.id,
          ticket: { message: "Again", page: null },
          appVersion: null,
        }),
      ),
    );
    expect(attempts.filter((attempt) => attempt.ok)).toHaveLength(TICKETS_PER_ACCOUNT.max);
    expect(attempts.filter((attempt) => !attempt.ok)).toEqual([
      { ok: false, error: "rate_limited" },
      { ok: false, error: "rate_limited" },
    ]);
    // Others are not held back.
    expect(
      (
        await createTicket({
          workspaceId,
          userId: other.id,
          ticket: { message: "Hi", page: null },
          appVersion: null,
        })
      ).ok,
    ).toBe(true);

    // Reports older than the window no longer count.
    await db()
      .update(supportTicket)
      .set({ createdAt: new Date(Date.now() - 2 * 60 * 60 * 1000) })
      .where(eq(supportTicket.userId, artist.id));
    expect(
      (
        await createTicket({
          workspaceId,
          userId: artist.id,
          ticket: { message: "Later", page: null },
          appVersion: null,
        })
      ).ok,
    ).toBe(true);
  });

  it("answers, closes and logs each change without the words", async () => {
    const workspaceId = await createWorkspace();
    const artist = await createUser("Nova Fixture");
    const admin = await createUser("Ada Admin");
    const id = await report(workspaceId, artist.id);

    expect(
      await updateTicket({
        ticketId: id,
        actorUserId: admin.id,
        update: { reply: null, status: "answered" },
      }),
    ).toEqual({ ok: false, error: "reply_required" });

    expect(
      await updateTicket({
        ticketId: id,
        actorUserId: admin.id,
        update: { reply: "Fixed in the next version.", status: "answered" },
      }),
    ).toEqual({
      ok: true,
      replyChanged: true,
      to: { address: artist.email, name: "Nova Fixture" },
    });
    const [answered] = await listOwnTickets(workspaceId, artist.id);
    expect(answered).toMatchObject({ status: "answered", reply: "Fixed in the next version." });
    expect(answered?.repliedAt).toBeInstanceOf(Date);

    expect(
      await updateTicket({
        ticketId: id,
        actorUserId: admin.id,
        update: { reply: null, status: "closed" },
      }),
    ).toMatchObject({ ok: true, replyChanged: false });
    expect(await getTicket(id)).toMatchObject({
      status: "closed",
      reply: "Fixed in the next version.",
    });

    // Saving with nothing changed adds nothing to the log.
    await updateTicket({
      ticketId: id,
      actorUserId: admin.id,
      update: { reply: null, status: "closed" },
    });

    const events = await auditFor(id);
    expect(events).toEqual([
      { action: "ticket_answered", details: { status: "answered" } },
      { action: "ticket_status_changed", details: { status: "closed" } },
    ]);
    expect(JSON.stringify(events)).not.toContain("Fixed");
  });

  it("answers nothing for a ticket that does not exist", async () => {
    const admin = await createUser("Ada Admin");
    expect(
      await updateTicket({
        ticketId: randomUUID(),
        actorUserId: admin.id,
        update: { reply: "Hello", status: "answered" },
      }),
    ).toEqual({ ok: false, error: "not_found" });
  });

  it("lists tickets for the admin, filtered by status", async () => {
    const workspaceId = await createWorkspace();
    const artist = await createUser();
    const admin = await createUser("Ada Admin");
    const openId = await report(workspaceId, artist.id, `Open one ${"x".repeat(300)}`);
    const closedId = await report(workspaceId, artist.id, "Closed one");
    await updateTicket({
      ticketId: closedId,
      actorUserId: admin.id,
      update: { reply: null, status: "closed" },
    });

    const open = await listTickets({ status: "open", page: 1 });
    expect(open.rows.map((row) => row.id)).toContain(openId);
    expect(open.rows.map((row) => row.id)).not.toContain(closedId);
    const row = open.rows.find((entry) => entry.id === openId);
    expect(row).toMatchObject({ status: "open", userEmail: artist.email });
    expect(row?.preview.length).toBe(160);

    const all = await listTickets({ page: 1 });
    expect(all.rows.map((entry) => entry.id)).toEqual(expect.arrayContaining([openId, closedId]));
  });

  it("goes when the workspace or the account is deleted", async () => {
    const workspaceId = await createWorkspace();
    const artist = await createUser();
    const id = await report(workspaceId, artist.id);
    await db().delete(workspace).where(eq(workspace.id, workspaceId));
    expect(await getTicket(id)).toBeNull();

    const secondWorkspaceId = await createWorkspace();
    const secondId = await report(secondWorkspaceId, artist.id);
    await db().delete(user).where(eq(user.id, artist.id));
    expect(await getTicket(secondId)).toBeNull();
  });
});
