import { sql } from "drizzle-orm";
import { check, index, pgEnum, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { TICKET_STATUSES } from "../../domain/support-tickets";
import { user } from "./auth";
import { timestamps, workspaceIdColumn } from "./columns";

export const ticketStatus = pgEnum("ticket_status", TICKET_STATUSES);

/**
 * A problem an artist reported to the people who run the instance, and the
 * admin's answer. Only what is needed to help: the words, the page path and
 * the app version. No IP address, browser or device. Deleting the workspace
 * or the account deletes the ticket.
 */
export const supportTicket = pgTable(
  "support_ticket",
  {
    id: uuid().primaryKey().defaultRandom(),
    workspaceId: workspaceIdColumn(),
    userId: uuid()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    message: text().notNull(),
    /** A path without query string or fragment, or a few words the artist typed. */
    pagePath: text(),
    appVersion: text(),
    status: ticketStatus().notNull().default("open"),
    reply: text(),
    repliedAt: timestamp({ withTimezone: true }),
    ...timestamps,
  },
  (table) => [
    index("support_ticket_workspace_id_user_id_created_at_idx").on(
      table.workspaceId,
      table.userId,
      table.createdAt.desc(),
    ),
    index("support_ticket_user_id_created_at_idx").on(table.userId, table.createdAt),
    index("support_ticket_status_created_at_idx").on(table.status, table.createdAt.desc()),
    check(
      "support_ticket_message_length_check",
      sql`char_length(${table.message}) between 1 and 4000`,
    ),
    check("support_ticket_reply_length_check", sql`char_length(${table.reply}) <= 4000`),
    check("support_ticket_page_path_length_check", sql`char_length(${table.pagePath}) <= 200`),
  ],
);
