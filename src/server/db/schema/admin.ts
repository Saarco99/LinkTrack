import {
  bigint,
  date,
  index,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import type { PlanChange } from "../../domain/plan-settings";
import { user } from "./auth";
import { workspaceIdColumn } from "./columns";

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
  "plan_settings_changed",
  "billing_cancel_failed",
  "ticket_answered",
  "ticket_status_changed",
  "billing_connected",
  "pool_track_taken_out",
  "pool_track_put_back",
  "pool_reports_closed",
  "pool_blocked",
  "pool_unblocked",
  "pool_message_deleted",
  "pool_message_kept",
  "pool_tester_added",
  "pool_tester_removed",
  "pool_tester_changed",
  "artist_page_taken_down",
  "artist_page_brought_back",
  "artist_page_reports_closed",
]);
/** Ids, plan names and plan settings only: never secrets, tokens, email bodies or audio URLs. */
export type AdminAuditDetails = Record<string, string | number | boolean | PlanChange[]>;
export type AdminAuditAction = (typeof adminAuditAction.enumValues)[number];

/**
 * Every platform admin action. A platform table, so it has no workspaceId
 * (like billing_event, legal_page and plan_catalog, the exceptions to the multi-tenancy
 * rule). Append-only: a trigger in the migration rejects UPDATE and DELETE.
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
    details: jsonb().$type<AdminAuditDetails>().notNull().default({}),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("admin_audit_event_created_at_idx").on(table.createdAt.desc()),
    index("admin_audit_event_target_idx").on(table.targetType, table.targetId),
  ],
);

/**
 * Audio bytes this instance served for a workspace, per UTC day: streams
 * and downloads. Internet traffic is the biggest running cost, so the admin
 * health screen watches it. Counts only, nothing about who listened.
 */
export const workspaceTrafficDaily = pgTable(
  "workspace_traffic_daily",
  {
    workspaceId: workspaceIdColumn(),
    day: date({ mode: "string" }).notNull(),
    bytesServed: bigint({ mode: "number" }).notNull().default(0),
  },
  (table) => [primaryKey({ columns: [table.workspaceId, table.day] })],
);

export const serverAlertKind = pgEnum("server_alert_kind", [
  "backup",
  "disk",
  "sending",
  "website",
]);

/**
 * Problems with the server itself that the admins are told about by email, one
 * row per kind (src/server/domain/server-alerts.ts explains the times). In the
 * database so that a restart, or a second process that checks at the same
 * moment, never sends an alert again. A platform table.
 */
export const serverAlert = pgTable("server_alert", {
  kind: serverAlertKind().primaryKey(),
  since: timestamp({ withTimezone: true }),
  reportedAt: timestamp({ withTimezone: true }),
  fineSince: timestamp({ withTimezone: true }),
  lastAttemptAt: timestamp({ withTimezone: true }),
  clearedAt: timestamp({ withTimezone: true }),
});
