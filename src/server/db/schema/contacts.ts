import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { timestamps, workspaceIdColumn } from "./columns";

/** Channels LinkTrack can deliver a campaign message on. */
export const deliveryChannel = pgEnum("delivery_channel", ["email", "soundcloud", "trackstack"]);
export type DeliveryChannel = (typeof deliveryChannel.enumValues)[number];

export const contactRole = pgEnum("contact_role", ["dj", "producer", "label", "press", "other"]);
export const contactTier = pgEnum("contact_tier", ["A", "B", "C"]);

export const contact = pgTable(
  "contact",
  {
    id: uuid().primaryKey().defaultRandom(),
    workspaceId: workspaceIdColumn(),
    name: text().notNull(),
    alias: text(),
    role: contactRole().notNull().default("other"),
    email: text(),
    /** De-duplication key for CSV import and opt-out matching. */
    emailNormalized: text(),
    soundcloudUrl: text(),
    soundcloudUrlNormalized: text(),
    trackstackInboxUrl: text(),
    instagramHandle: text(),
    /** ISO 3166-1 alpha-2. */
    country: text(),
    timezone: text(),
    genres: text()
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    tags: text()
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    tier: contactTier(),
    preferredChannel: deliveryChannel(),
    labelDemoPolicy: text(),
    notes: text(),
    /** The artist's own flag. Recipient opt-outs live in `suppression`. */
    doNotContact: boolean().notNull().default(false),
    lastContactedAt: timestamp({ withTimezone: true }),
    archivedAt: timestamp({ withTimezone: true }),
    ...timestamps,
  },
  (table) => [
    unique("contact_workspace_id_id_key").on(table.workspaceId, table.id),
    unique("contact_workspace_id_email_normalized_key").on(
      table.workspaceId,
      table.emailNormalized,
    ),
    unique("contact_workspace_id_soundcloud_url_normalized_key").on(
      table.workspaceId,
      table.soundcloudUrlNormalized,
    ),
    index("contact_workspace_id_archived_at_idx").on(table.workspaceId, table.archivedAt),
    index("contact_tags_idx").using("gin", table.tags),
    check(
      "contact_email_normalized_check",
      sql`(${table.email} is null) = (${table.emailNormalized} is null)`,
    ),
    check(
      "contact_soundcloud_url_normalized_check",
      sql`(${table.soundcloudUrl} is null) = (${table.soundcloudUrlNormalized} is null)`,
    ),
    check("contact_country_check", sql`${table.country} ~ '^[A-Z]{2}$'`),
  ],
);

/** Identifiers an opt-out can be recorded against; wider than delivery channels. */
export const suppressionChannel = pgEnum("suppression_channel", [
  "email",
  "soundcloud",
  "trackstack",
  "instagram",
]);
export type SuppressionChannel = (typeof suppressionChannel.enumValues)[number];

export const suppressionSource = pgEnum("suppression_source", [
  "unsubscribe_link",
  "listening_page",
  "manual",
  "bounce",
  "complaint",
]);

/**
 * Kept when a contact is erased: keeping someone's objection is the minimum
 * needed to honour it (ADR-0003 §6). Values are encrypted and matched through
 * a blind index, never listed.
 */
export const suppression = pgTable(
  "suppression",
  {
    id: uuid().primaryKey().defaultRandom(),
    workspaceId: workspaceIdColumn(),
    channel: suppressionChannel().notNull(),
    valueEncrypted: text().notNull(),
    valueHmac: text().notNull(),
    source: suppressionSource().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique("suppression_workspace_id_channel_value_hmac_key").on(
      table.workspaceId,
      table.channel,
      table.valueHmac,
    ),
  ],
);
