import "server-only";
import { and, count, desc, eq, gt, sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import { supportTicket, user } from "@/server/db/schema";
import {
  TICKETS_PER_ACCOUNT,
  planTicketUpdate,
  type TicketInput,
  type TicketStatus,
  type TicketUpdate,
} from "@/server/domain/support-tickets";
import { recordAdminAudit } from "./admin-audit";
import { ADMIN_PAGE_SIZE } from "./admin-users";

/** How many of their own reports an artist sees: the newest ones. */
const OWN_TICKETS_SHOWN = 50;
/** Characters of the message shown in the admin list. */
const PREVIEW_LENGTH = 160;

export interface OwnTicket {
  id: string;
  message: string;
  pagePath: string | null;
  status: TicketStatus;
  reply: string | null;
  repliedAt: Date | null;
  createdAt: Date;
}

export type CreateTicketResult = { ok: true; id: string } | { ok: false; error: "rate_limited" };

/**
 * Stores a new report, at most `TICKETS_PER_ACCOUNT` per account and rolling
 * window. The tickets themselves are the counter, so nothing else is kept.
 */
export async function createTicket(input: {
  workspaceId: string;
  userId: string;
  ticket: TicketInput;
  appVersion: string | null;
}): Promise<CreateTicketResult> {
  const { max, windowSeconds } = TICKETS_PER_ACCOUNT;
  return db().transaction(async (tx) => {
    // Serialises one account's submissions, so two at once cannot both slip under the cap.
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${`support-ticket:${input.userId}`}))`,
    );
    const [recent] = await tx
      .select({ count: count() })
      .from(supportTicket)
      .where(
        and(
          eq(supportTicket.userId, input.userId),
          gt(supportTicket.createdAt, sql`now() - make_interval(secs => ${windowSeconds})`),
        ),
      );
    if ((recent?.count ?? 0) >= max) return { ok: false, error: "rate_limited" } as const;
    const [row] = await tx
      .insert(supportTicket)
      .values({
        workspaceId: input.workspaceId,
        userId: input.userId,
        message: input.ticket.message,
        pagePath: input.ticket.page,
        appVersion: input.appVersion,
      })
      .returning({ id: supportTicket.id });
    if (!row) throw new Error("insert returned nothing");
    return { ok: true, id: row.id } as const;
  });
}

/** The member's own reports, newest first. Scoped to both workspace and user. */
export async function listOwnTickets(workspaceId: string, userId: string): Promise<OwnTicket[]> {
  return db()
    .select({
      id: supportTicket.id,
      message: supportTicket.message,
      pagePath: supportTicket.pagePath,
      status: supportTicket.status,
      reply: supportTicket.reply,
      repliedAt: supportTicket.repliedAt,
      createdAt: supportTicket.createdAt,
    })
    .from(supportTicket)
    .where(and(eq(supportTicket.workspaceId, workspaceId), eq(supportTicket.userId, userId)))
    .orderBy(desc(supportTicket.createdAt), desc(supportTicket.id))
    .limit(OWN_TICKETS_SHOWN);
}

// Admin side: a platform view across every workspace, behind requireAdmin().

export interface AdminTicketRow {
  id: string;
  status: TicketStatus;
  preview: string;
  createdAt: Date;
  repliedAt: Date | null;
  userEmail: string;
}

export async function listTickets(input: {
  status?: TicketStatus;
  page: number;
}): Promise<{ rows: AdminTicketRow[]; hasMore: boolean }> {
  const rows = await db()
    .select({
      id: supportTicket.id,
      status: supportTicket.status,
      preview: sql<string>`left(${supportTicket.message}, ${PREVIEW_LENGTH})`,
      createdAt: supportTicket.createdAt,
      repliedAt: supportTicket.repliedAt,
      userEmail: user.email,
    })
    .from(supportTicket)
    .innerJoin(user, eq(user.id, supportTicket.userId))
    .where(input.status ? eq(supportTicket.status, input.status) : undefined)
    .orderBy(desc(supportTicket.createdAt), desc(supportTicket.id))
    .limit(ADMIN_PAGE_SIZE + 1)
    .offset((input.page - 1) * ADMIN_PAGE_SIZE);
  return { rows: rows.slice(0, ADMIN_PAGE_SIZE), hasMore: rows.length > ADMIN_PAGE_SIZE };
}

export async function countOpenTickets(): Promise<number> {
  const [row] = await db()
    .select({ count: count() })
    .from(supportTicket)
    .where(eq(supportTicket.status, "open"));
  return row?.count ?? 0;
}

export interface AdminTicket extends OwnTicket {
  appVersion: string | null;
  userId: string;
  userName: string;
  userEmail: string;
}

export async function getTicket(ticketId: string): Promise<AdminTicket | null> {
  const [row] = await db()
    .select({
      id: supportTicket.id,
      message: supportTicket.message,
      pagePath: supportTicket.pagePath,
      appVersion: supportTicket.appVersion,
      status: supportTicket.status,
      reply: supportTicket.reply,
      repliedAt: supportTicket.repliedAt,
      createdAt: supportTicket.createdAt,
      userId: supportTicket.userId,
      userName: user.name,
      userEmail: user.email,
    })
    .from(supportTicket)
    .innerJoin(user, eq(user.id, supportTicket.userId))
    .where(eq(supportTicket.id, ticketId))
    .limit(1);
  return row ?? null;
}

export type UpdateTicketResult =
  | {
      ok: true;
      replyChanged: boolean;
      /** Who to tell about a new reply. */
      to: { address: string; name: string };
    }
  | { ok: false; error: "not_found" | "reply_required" };

/**
 * Saves an admin's reply and status. Each change goes to the admin log with
 * the ticket's id and status only, never the words.
 */
export async function updateTicket(input: {
  ticketId: string;
  actorUserId: string;
  update: TicketUpdate;
}): Promise<UpdateTicketResult> {
  return db().transaction(async (tx) => {
    const [current] = await tx
      .select({
        status: supportTicket.status,
        reply: supportTicket.reply,
        address: user.email,
        name: user.name,
      })
      .from(supportTicket)
      .innerJoin(user, eq(user.id, supportTicket.userId))
      .where(eq(supportTicket.id, input.ticketId))
      .for("update", { of: supportTicket })
      .limit(1);
    if (!current) return { ok: false, error: "not_found" } as const;
    const plan = planTicketUpdate(current, input.update);
    if (!plan.ok) return plan;
    if (plan.replyChanged || plan.statusChanged) {
      await tx
        .update(supportTicket)
        .set({
          reply: plan.reply,
          status: plan.status,
          ...(plan.replyChanged ? { repliedAt: new Date() } : {}),
        })
        .where(eq(supportTicket.id, input.ticketId));
    }
    const audit = {
      actorUserId: input.actorUserId,
      targetType: "ticket",
      targetId: input.ticketId,
    } as const;
    if (plan.replyChanged) {
      await recordAdminAudit(
        { ...audit, action: "ticket_answered", details: { status: plan.status } },
        tx,
      );
    } else if (plan.statusChanged) {
      await recordAdminAudit(
        { ...audit, action: "ticket_status_changed", details: { status: plan.status } },
        tx,
      );
    }
    return {
      ok: true,
      replyChanged: plan.replyChanged,
      to: { address: current.address, name: current.name },
    } as const;
  });
}
