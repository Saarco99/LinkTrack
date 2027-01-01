import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  foreignKey,
  index,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { timestamps, workspaceIdColumn } from "./columns";
import { workspace } from "./workspace";

/** Channels LinkTrack can deliver a campaign message on. */
export const deliveryChannel = pgEnum("delivery_channel", [
  "email",
  "soundcloud",
  "trackstack",
  "instagram",
  "whatsapp",
]);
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
    /** The profile picture SoundCloud's oEmbed named, 100×100, on sndcdn.com only. */
    soundcloudAvatarUrl: text(),
    /** When the worker last looked for a missing picture; null means it still should. */
    soundcloudAvatarCheckedAt: timestamp({ withTimezone: true }),
    trackstackInboxUrl: text(),
    instagramHandle: text(),
    /** E.164: `+`, the country code and the number, digits only. */
    whatsappNumber: text(),
    /** ISO 3166-1 alpha-2. */
    country: text(),
    /** Always empty since 0078: time zones left the app. A later migration can drop it. */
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
    /**
     * The bell, "Tell me when they listen": since when it is on, null when it
     * is off. A time, because what came before it is not told.
     */
    bellSince: timestamp({ withTimezone: true, precision: 3 }),
    lastContactedAt: timestamp({ withTimezone: true }),
    /**
     * When an email to this address last bounced because the address does
     * not exist. Campaigns warn about it; it clears when the email changes.
     */
    emailBouncedAt: timestamp({ withTimezone: true }),
    archivedAt: timestamp({ withTimezone: true }),
    /** A fictional demo contact: blocked from every channel, removed with the sample data. */
    isSample: boolean().notNull().default(false),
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
      "contact_email_bounced_at_check",
      sql`${table.emailBouncedAt} is null or ${table.email} is not null`,
    ),
    check(
      "contact_soundcloud_url_normalized_check",
      sql`(${table.soundcloudUrl} is null) = (${table.soundcloudUrlNormalized} is null)`,
    ),
    check("contact_whatsapp_number_check", sql`${table.whatsappNumber} ~ '^[+][1-9][0-9]{6,14}$'`),
    check("contact_country_check", sql`${table.country} ~ '^[A-Z]{2}$'`),
    // A picture only comes with a profile, and only from SoundCloud's image host.
    check(
      "contact_soundcloud_avatar_url_check",
      sql`${table.soundcloudAvatarUrl} is null or (${table.soundcloudUrl} is not null and ${table.soundcloudAvatarUrl} ~ '^https://([a-z0-9-]+\\.)*sndcdn\\.com/avatars-' and char_length(${table.soundcloudAvatarUrl}) <= 300)`,
    ),
  ],
);

/**
 * Pairs the artist marked as two different people, so the duplicate finder
 * stops suggesting them. Stored with the smaller id first; erasing either
 * contact removes the pair.
 */
export const contactDuplicateDismissal = pgTable(
  "contact_duplicate_dismissal",
  {
    workspaceId: workspaceIdColumn(),
    contactAId: uuid().notNull(),
    contactBId: uuid().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({
      name: "contact_duplicate_dismissal_pkey",
      columns: [table.workspaceId, table.contactAId, table.contactBId],
    }),
    foreignKey({
      name: "contact_duplicate_dismissal_contact_a_fk",
      columns: [table.workspaceId, table.contactAId],
      foreignColumns: [contact.workspaceId, contact.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "contact_duplicate_dismissal_contact_b_fk",
      columns: [table.workspaceId, table.contactBId],
      foreignColumns: [contact.workspaceId, contact.id],
    }).onDelete("cascade"),
    index("contact_duplicate_dismissal_contact_b_id_idx").on(table.contactBId),
    check(
      "contact_duplicate_dismissal_order_check",
      sql`${table.contactAId} < ${table.contactBId}`,
    ),
  ],
);

/** Identifiers an opt-out can be recorded against; wider than delivery channels. */
export const suppressionChannel = pgEnum("suppression_channel", [
  "email",
  "soundcloud",
  "trackstack",
  "instagram",
  "whatsapp",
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
 * a blind index, never listed. A contact erased before the opt-out left no
 * value to encrypt, only its one-way code (`services/erased-addresses.ts`).
 */
export const suppression = pgTable(
  "suppression",
  {
    id: uuid().primaryKey().defaultRandom(),
    workspaceId: workspaceIdColumn(),
    channel: suppressionChannel().notNull(),
    /** Null when only the one-way code of the address is known. */
    valueEncrypted: text(),
    valueHmac: text().notNull(),
    source: suppressionSource().notNull(),
    /** The demo opt-out of a sample contact; a real opt-out of the same value clears it. */
    isSample: boolean().notNull().default(false),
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

/**
 * The random key of the workspace's `erased_address` codes, encrypted. Made
 * with the first code; it must stay as long as an opt-out uses it.
 */
export const erasedAddressKey = pgTable("erased_address_key", {
  workspaceId: uuid()
    .primaryKey()
    .references(() => workspace.id, { onDelete: "cascade" }),
  keyEncrypted: text().notNull(),
});
