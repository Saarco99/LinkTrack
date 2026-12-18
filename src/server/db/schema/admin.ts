import { index, jsonb, pgEnum, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { user } from "./auth";

export const adminAuditAction = pgEnum("admin_audit_action", [
  "admin_granted",
  "admin_revoked",
  "admin_signed_in",
  "user_suspended",
  "user_unsuspended",
  "user_signed_out",
  "plan_granted",
  "plan_grant_revoked",
  "legal_page_published",
  "billing_cancel_failed",
]);
export type AdminAuditAction = (typeof adminAuditAction.enumValues)[number];

/**
 * Every platform admin action. A platform table, so it has no workspaceId
 * (the one stated exception to the multi-tenancy rule). Append-only: a
 * trigger in the migration rejects UPDATE and DELETE.
 */
export const adminAuditEvent = pgTable(
  "admin_audit_event",
  {
    id: uuid().primaryKey().defaultRandom(),
    /** Null when the action came from the server command line. */
    actorUserId: uuid().references(() => user.id, { onDelete: "set null" }),
    action: adminAuditAction().notNull(),
    targetType: text().notNull(),
    targetId: text(),
    note: text(),
    /** Ids and plan names only: never secrets, tokens, email bodies or audio URLs. */
    details: jsonb().$type<Record<string, string | number | boolean>>().notNull().default({}),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("admin_audit_event_created_at_idx").on(table.createdAt.desc()),
    index("admin_audit_event_target_idx").on(table.targetType, table.targetId),
  ],
);
