import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { user } from "./auth";

export const workspaceRole = pgEnum("workspace_role", ["owner", "admin", "member"]);
export type WorkspaceRole = (typeof workspaceRole.enumValues)[number];

export const workspace = pgTable(
  "workspace",
  {
    id: uuid().primaryKey().defaultRandom(),
    name: text().notNull(),
    /** IANA zone of the artist's clock. It follows their device (`domain/artist-time-zone.ts`). */
    timezone: text().notNull().default("UTC"),
    defaultLinkExpiryDays: integer().notNull().default(30),
    /** Not used: listening history is kept until the artist deletes it (ADR-0003, 2026-12-24). */
    rawEventRetentionDays: integer().notNull().default(180),
    privacyNotice: text(),
    /** Optional postal address added to the email footer when set. */
    mailingAddress: text(),
    /**
     * The artist's own opt-out wording, with the link placeholder. Null shows
     * the translated default, so it follows the instance language.
     */
    optOutLine: text(),
    /**
     * Whether messages carry the opt-out line. The artist may turn it off;
     * the listening page keeps its own opt-out link either way.
     */
    optOutLineEnabled: boolean().notNull().default(true),
    /**
     * Emails also carry an HTML part with the links as buttons (Pro and Max,
     * off by default). The plain text stays the same.
     */
    emailButtons: boolean().notNull().default(false),
    /**
     * After an answer, a listening page has one line that leads to the track
     * pool (services/pool-line.ts). The artist may turn it off, on every plan.
     */
    poolLine: boolean().notNull().default(true),
    dailyDigestEnabled: boolean().notNull().default(false),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    check(
      "workspace_link_expiry_days_check",
      sql`${table.defaultLinkExpiryDays} between 1 and 365`,
    ),
    check(
      "workspace_raw_event_retention_days_check",
      sql`${table.rawEventRetentionDays} between 1 and 3650`,
    ),
  ],
);

// Membership instead of user.workspaceId, so label mode (several users, several
// workspaces) needs no change to the auth tables. See ADR-0001.
export const workspaceMember = pgTable(
  "workspace_member",
  {
    workspaceId: uuid()
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    userId: uuid()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    role: workspaceRole().notNull().default("member"),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.workspaceId, table.userId] }),
    index("workspace_member_user_id_idx").on(table.userId),
  ],
);
