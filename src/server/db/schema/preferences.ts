import { sql } from "drizzle-orm";
import { check, foreignKey, pgTable, primaryKey, text, uuid } from "drizzle-orm/pg-core";
import { timestamps, workspaceIdColumn } from "./columns";
import { workspaceMember } from "./workspace";

/**
 * How one member likes their screens, per workspace: in label mode each
 * member keeps their own view. Leaving the workspace removes the row.
 */
export const memberPreference = pgTable(
  "member_preference",
  {
    workspaceId: workspaceIdColumn(),
    userId: uuid().notNull(),
    /** Sent-page squares in display order; null shows the defaults. Keys are checked in the app. */
    sentTiles: text().array(),
    ...timestamps,
  },
  (table) => [
    primaryKey({ columns: [table.workspaceId, table.userId] }),
    foreignKey({
      name: "member_preference_member_fk",
      columns: [table.workspaceId, table.userId],
      foreignColumns: [workspaceMember.workspaceId, workspaceMember.userId],
    }).onDelete("cascade"),
    check(
      "member_preference_sent_tiles_check",
      sql`coalesce(cardinality(${table.sentTiles}), 0) <= 32`,
    ),
  ],
);
