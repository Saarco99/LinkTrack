import "server-only";
import { db } from "@/server/db/client";
import { adminAuditEvent, type AdminAuditAction } from "@/server/db/schema";

type Executor = Pick<ReturnType<typeof db>, "insert">;

export type AdminAuditTarget = "user" | "workspace" | "legal_page" | "subscription";

export interface AdminAuditInput {
  /** Null when the action came from the server command line. */
  actorUserId: string | null;
  action: AdminAuditAction;
  targetType: AdminAuditTarget;
  targetId?: string;
  note?: string;
  /** Ids and plan names only: never secrets, tokens, email bodies or audio URLs. */
  details?: Record<string, string | number | boolean>;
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
