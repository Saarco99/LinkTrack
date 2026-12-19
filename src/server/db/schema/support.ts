import { sql } from "drizzle-orm";
import {
  check,
  date,
  foreignKey,
  index,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { SUPPORT_KINDS } from "../../domain/support-log";
import { user } from "./auth";
import { timestamps, workspaceIdColumn } from "./columns";
import { contact } from "./contacts";
import { track } from "./library";

export const supportKind = pgEnum("support_kind", SUPPORT_KINDS);

/**
 * "Where it was played": one radio show, DJ set, chart or playlist the artist
 * logged for a track. Who played it is a contact or a typed name. Erasing or
 * deleting the contact deletes their entries; a merge moves them first.
 */
export const supportEntry = pgTable(
  "support_entry",
  {
    id: uuid().primaryKey().defaultRandom(),
    workspaceId: workspaceIdColumn(),
    trackId: uuid().notNull(),
    contactId: uuid(),
    /** Only when no contact was picked. Never shown on a shared report. */
    supporterName: text(),
    kind: supportKind().notNull(),
    /** The show, mix, chart or playlist. */
    outlet: text(),
    playedOn: date({ mode: "string" }).notNull(),
    url: text(),
    ...timestamps,
  },
  (table) => [
    unique("support_entry_workspace_id_id_key").on(table.workspaceId, table.id),
    foreignKey({
      name: "support_entry_track_fk",
      columns: [table.workspaceId, table.trackId],
      foreignColumns: [track.workspaceId, track.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "support_entry_contact_fk",
      columns: [table.workspaceId, table.contactId],
      foreignColumns: [contact.workspaceId, contact.id],
    }).onDelete("cascade"),
    index("support_entry_workspace_id_track_id_idx").on(table.workspaceId, table.trackId),
    index("support_entry_contact_id_idx").on(table.contactId),
    check(
      "support_entry_who_check",
      sql`${table.contactId} is not null or ${table.supporterName} is not null`,
    ),
    check(
      "support_entry_length_check",
      sql`char_length(${table.supporterName}) <= 200 and char_length(${table.outlet}) <= 200 and char_length(${table.url}) <= 2000`,
    ),
  ],
);

/**
 * A read-only link to a track's report, for a label or the press. Like a
 * listening link, only the SHA-256 of its random token is stored; the artist
 * sees the link once, when it is made.
 */
export const trackReportLink = pgTable(
  "track_report_link",
  {
    id: uuid().primaryKey().defaultRandom(),
    workspaceId: workspaceIdColumn(),
    trackId: uuid().notNull(),
    tokenHash: text().notNull(),
    /** The artist's own note, such as who the link is for. Never on the report. */
    label: text(),
    expiresAt: timestamp({ withTimezone: true }),
    revokedAt: timestamp({ withTimezone: true }),
    createdBy: uuid().references(() => user.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (table) => [
    unique("track_report_link_token_hash_key").on(table.tokenHash),
    foreignKey({
      name: "track_report_link_track_fk",
      columns: [table.workspaceId, table.trackId],
      foreignColumns: [track.workspaceId, track.id],
    }).onDelete("cascade"),
    index("track_report_link_workspace_id_track_id_idx").on(table.workspaceId, table.trackId),
    check("track_report_link_label_length_check", sql`char_length(${table.label}) <= 100`),
  ],
);
