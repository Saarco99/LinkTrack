import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { timestamps, workspaceIdColumn } from "./columns";

// `gmail_api` sends through the Gmail API after "Connect Gmail"; it has no
// SMTP settings, and IMAP only when the artist adds an app password for replies.
export const channelAccountType = pgEnum("channel_account_type", ["smtp_imap", "gmail_api"]);
// `none` is for local test servers such as Mailpit, which speak no TLS. The
// settings page warns against it for real accounts.
export const connectionSecurity = pgEnum("connection_security", ["tls", "starttls", "none"]);
export const channelAccountStatus = pgEnum("channel_account_status", ["active", "paused", "error"]);

export const channelAccount = pgTable(
  "channel_account",
  {
    id: uuid().primaryKey().defaultRandom(),
    workspaceId: workspaceIdColumn(),
    type: channelAccountType().notNull().default("smtp_imap"),
    label: text().notNull(),
    fromName: text().notNull(),
    fromEmail: text().notNull(),
    // Required for `smtp_imap` (see the check below), empty for `gmail_api`.
    smtpHost: text(),
    smtpPort: integer(),
    smtpSecurity: connectionSecurity(),
    smtpUsername: text(),
    // IMAP is optional: without it, reply detection is off and replies are
    // logged by hand.
    imapHost: text(),
    imapPort: integer(),
    imapSecurity: connectionSecurity(),
    imapUsername: text(),
    imapMailbox: text(),
    /**
     * Encrypted JSON with the SMTP and IMAP passwords, or the Gmail refresh
     * token and the optional IMAP app password. Never sent to the client.
     */
    credentialsEncrypted: text().notNull(),
    dailyCap: integer().notNull().default(50),
    paceMinSeconds: integer().notNull().default(30),
    paceMaxSeconds: integer().notNull().default(90),
    listUnsubscribeHeader: boolean().notNull().default(false),
    /** With a row lock, serializes sending per account. */
    nextSendAt: timestamp({ withTimezone: true }),
    imapUidValidity: bigint({ mode: "number" }),
    imapLastUid: bigint({ mode: "number" }),
    imapLastSyncedAt: timestamp({ withTimezone: true }),
    status: channelAccountStatus().notNull().default("active"),
    lastError: text(),
    lastVerifiedAt: timestamp({ withTimezone: true }),
    ...timestamps,
  },
  (table) => [
    unique("channel_account_workspace_id_id_key").on(table.workspaceId, table.id),
    check("channel_account_smtp_port_check", sql`${table.smtpPort} between 1 and 65535`),
    check("channel_account_imap_port_check", sql`${table.imapPort} between 1 and 65535`),
    check("channel_account_daily_cap_check", sql`${table.dailyCap} between 1 and 2000`),
    check(
      "channel_account_pace_check",
      sql`${table.paceMinSeconds} >= 0 and ${table.paceMaxSeconds} >= ${table.paceMinSeconds}`,
    ),
    check(
      "channel_account_smtp_complete_check",
      sql`${table.type} <> 'smtp_imap' or num_nulls(${table.smtpHost}, ${table.smtpPort}, ${table.smtpSecurity}, ${table.smtpUsername}) = 0`,
    ),
    check(
      "channel_account_imap_complete_check",
      sql`num_nulls(${table.imapHost}, ${table.imapPort}, ${table.imapSecurity}, ${table.imapUsername}) in (0, 4)`,
    ),
  ],
);
