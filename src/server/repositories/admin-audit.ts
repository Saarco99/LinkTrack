import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import { adminAuditEvent, type AdminAuditAction, type AdminAuditDetails } from "@/server/db/schema";

type Executor = Pick<ReturnType<typeof db>, "insert">;

export type AdminAuditTarget =
  | "user"
  | "workspace"
  | "legal_page"
  | "subscription"
  | "plan_catalog"
  | "ticket"
  | "billing"
  | "track"
  | "pool_tester"
  | "artist_page";

export interface AdminAuditInput {
  /** Null when the action came from the server command line. */
  actorUserId: string | null;
  action: AdminAuditAction;
  targetType: AdminAuditTarget;
  targetId?: string;
  note?: string;
  details?: AdminAuditDetails;
}

export async function recordAdminAudit(event: AdminAuditInput, executor: Executor = db()) {
  await executor.insert(adminAuditEvent).values({
    actorUserId: event.actorUserId,
    action: event.action,
    targetType: event.targetType,
    targetId: event.targetId ?? null,
    note: event.note ?? null,
    details: event.details ?? {},
  });
}

/** One "admin signed in" event per admin session, not one per page view. */
export async function recordAdminSessionOnce(userId: string, sessionId: string): Promise<void> {
  await db().transaction(async (tx) => {
    // Serialises concurrent first page loads of the same session.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${sessionId}))`);
    const [seen] = await tx
      .select({ id: adminAuditEvent.id })
      .from(adminAuditEvent)
      .where(
        and(
          eq(adminAuditEvent.actorUserId, userId),
          eq(adminAuditEvent.action, "admin_signed_in"),
          sql`${adminAuditEvent.details}->>'sessionId' = ${sessionId}`,
        ),
      )
      .limit(1);
    if (seen) return;
    await recordAdminAudit(
      {
        actorUserId: userId,
        action: "admin_signed_in",
        targetType: "user",
        targetId: userId,
        details: { sessionId },
      },
      tx,
    );
  });
}
