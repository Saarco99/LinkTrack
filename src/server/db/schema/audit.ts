import { index, jsonb, pgEnum, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { user } from "./auth";
import { workspaceIdColumn } from "./columns";

export const auditActor = pgEnum("audit_actor", ["user", "system", "recipient"]);

export const auditLog = pgTable(
  "audit_log",
  {
    id: uuid().primaryKey().defaultRandom(),
    workspaceId: workspaceIdColumn(),
    actorKind: auditActor().notNull(),
    actorUserId: uuid().references(() => user.id, { onDelete: "set null" }),
    action: text().notNull(),
    entity: text(),
    entityId: text(),
    /** Never secrets or contact data. */
    meta: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("audit_log_workspace_id_created_at_idx").on(table.workspaceId, table.createdAt),
  ],
);
