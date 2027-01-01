import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { PAGE_LOOKS } from "../../domain/artist-page/looks";
import { PART_KINDS, type Show } from "../../domain/artist-page/parts";
import { PAGE_REPORT_REASONS } from "../../domain/artist-page/reports";
import type { HexColor } from "../../domain/color";
import { timestamps, workspaceIdColumn } from "./columns";
import { track } from "./library";
import { workspace } from "./workspace";

export const artistPageLook = pgEnum("artist_page_look", PAGE_LOOKS);
export const artistPagePartKind = pgEnum("artist_page_part_kind", PART_KINDS);
export const artistPageReportReason = pgEnum("artist_page_report_reason", PAGE_REPORT_REASONS);
export const artistPageReportDecision = pgEnum("artist_page_report_decision", [
  "taken_down",
  "kept",
]);

/**
 * The public page of an artist, linktrack.app/@name (ADR-0010), one for each
 * workspace. Picture, name, words and profiles are those of the artist's
 * profile, and not kept a second time.
 */
export const artistPage = pgTable(
  "artist_page",
  {
    workspaceId: uuid()
      .primaryKey()
      .references(() => workspace.id, { onDelete: "cascade" }),
    /** Whether the artist turned it on. */
    isOn: boolean().notNull().default(false),
    /** Whether it was ever on. Until then nobody knows its addresses, and one that is changed is free at once. */
    wasOn: boolean().notNull().default(false),
    look: artistPageLook().notNull().default("classic"),
    accent: text().$type<HexColor>().notNull(),
    /** An admin took it down: nobody sees it, whatever the artist sets. The artist reads the reason. */
    takenDownAt: timestamp({ withTimezone: true }),
    takenDownReason: text(),
    ...timestamps,
  },
  (table) => [
    // The accent ends up in the page's CSS, so nothing but a colour is ever stored.
    check("artist_page_accent_check", sql`${table.accent} ~ '^#[0-9a-f]{6}$'`),
    check("artist_page_was_on_check", sql`${table.wasOn} or not ${table.isOn}`),
    check(
      "artist_page_taken_down_check",
      sql`(${table.takenDownAt} is null) = (${table.takenDownReason} is null)`,
    ),
  ],
);

/**
 * The names of a page: the one of now (`replacedAt` is null) and older ones,
 * which lead to the page for 90 days (domain/artist-page/address.ts). All in
 * one table, so that the primary key decides when two people want one name.
 */
export const artistPageAddress = pgTable(
  "artist_page_address",
  {
    address: text().primaryKey(),
    workspaceId: uuid()
      .notNull()
      .references(() => artistPage.workspaceId, { onDelete: "cascade" }),
    replacedAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("artist_page_address_current_key")
      .on(table.workspaceId)
      .where(sql`${table.replacedAt} is null`),
    index("artist_page_address_workspace_id_idx").on(table.workspaceId),
    check(
      "artist_page_address_address_check",
      sql`${table.address} ~ '^[a-z0-9][a-z0-9._-]{1,28}[a-z0-9]$'`,
    ),
  ],
);

/**
 * One part of the page, top to bottom by `position`. A release is a track of
 * the artist: title, cover and shops are read from the track at every view,
 * and only while it is out.
 */
export const artistPagePart = pgTable(
  "artist_page_part",
  {
    id: uuid().primaryKey().defaultRandom(),
    workspaceId: workspaceIdColumn(),
    kind: artistPagePartKind().notNull(),
    position: smallint().notNull(),
    isOn: boolean().notNull().default(true),
    /** One link of a page may stand out. */
    standsOut: boolean().notNull().default(false),
    /** Calendar days on the artist's clock, both included. */
    showFrom: date({ mode: "string" }),
    hideAfter: date({ mode: "string" }),
    title: text(),
    /** The small line, or the words of a text. */
    note: text(),
    url: text(),
    /** For bookings. It is never in the page, only in the answer to a press. */
    email: text(),
    /** Only ever read and saved with their part. */
    shows: jsonb().$type<Show[]>().notNull().default([]),
    trackId: uuid(),
    /** A link's own picture, kept like the artist's (`artist_picture`). */
    pictureId: text(),
    pictureStorageKey: text(),
    pictureContentType: text(),
    pictureSizeBytes: integer(),
    ...timestamps,
  },
  (table) => [
    index("artist_page_part_workspace_id_position_idx").on(table.workspaceId, table.position),
    uniqueIndex("artist_page_part_stands_out_key")
      .on(table.workspaceId)
      .where(sql`${table.standsOut}`),
    foreignKey({
      name: "artist_page_part_page_fk",
      columns: [table.workspaceId],
      foreignColumns: [artistPage.workspaceId],
    }).onDelete("cascade"),
    foreignKey({
      name: "artist_page_part_track_fk",
      columns: [table.workspaceId, table.trackId],
      foreignColumns: [track.workspaceId, track.id],
    }).onDelete("cascade"),
    index("artist_page_part_workspace_id_track_id_idx").on(table.workspaceId, table.trackId),
    // Each kind has what it needs, and only what belongs to it.
    check(
      "artist_page_part_link_check",
      sql`(${table.kind} = 'link') = (${table.url} is not null) and (${table.kind} = 'link' or (not ${table.standsOut} and ${table.pictureId} is null))`,
    ),
    check(
      "artist_page_part_release_check",
      sql`(${table.kind} = 'release') = (${table.trackId} is not null)`,
    ),
    check(
      "artist_page_part_booking_check",
      sql`(${table.kind} = 'booking') = (${table.email} is not null)`,
    ),
    check(
      "artist_page_part_title_check",
      sql`${table.title} is not null or ${table.kind} in ('release', 'text')`,
    ),
    check(
      "artist_page_part_url_check",
      sql`${table.url} ~ '^https://' and char_length(${table.url}) <= 2000`,
    ),
    check("artist_page_part_shows_check", sql`jsonb_typeof(${table.shows}) = 'array'`),
    check("artist_page_part_days_check", sql`${table.showFrom} <= ${table.hideAfter}`),
    unique("artist_page_part_picture_id_key").on(table.pictureId),
    unique("artist_page_part_picture_storage_key_key").on(table.pictureStorageKey),
    check(
      "artist_page_part_picture_check",
      sql`num_nonnulls(${table.pictureId}, ${table.pictureStorageKey}, ${table.pictureContentType}, ${table.pictureSizeBytes}) in (0, 4) and ${table.pictureContentType} in ('image/webp', 'image/jpeg') and ${table.pictureSizeBytes} > 0`,
    ),
  ],
);

/**
 * What a visitor reported about a page. Nothing says who it was, except an
 * address they left for an answer. Deleted after a time
 * (domain/artist-page/reports.ts).
 */
export const artistPageReport = pgTable(
  "artist_page_report",
  {
    id: uuid().primaryKey().defaultRandom(),
    workspaceId: uuid()
      .notNull()
      .references(() => artistPage.workspaceId, { onDelete: "cascade" }),
    reason: artistPageReportReason().notNull(),
    words: text(),
    email: text(),
    decision: artistPageReportDecision(),
    decidedAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("artist_page_report_workspace_id_idx").on(table.workspaceId, table.createdAt),
    check(
      "artist_page_report_decided_check",
      sql`(${table.decision} is null) = (${table.decidedAt} is null)`,
    ),
  ],
);

/**
 * How many people were on a page on one day of the artist's clock, and what they heard. Nothing
 * says who: that is known in memory for the day, and nowhere else
 * (domain/artist-page/visitors.ts). Deleted after a time.
 */
export const artistPageDay = pgTable(
  "artist_page_day",
  {
    workspaceId: uuid()
      .notNull()
      .references(() => artistPage.workspaceId, { onDelete: "cascade" }),
    day: date({ mode: "string" }).notNull(),
    visitors: integer().notNull().default(0),
    /** How often a short was heard for more than 5 seconds, once for each visitor and track. */
    plays: integer().notNull().default(0),
    /** What its sound weighed, for the limit of a day. */
    soundBytes: bigint({ mode: "number" }).notNull().default(0),
  },
  (table) => [
    primaryKey({ columns: [table.workspaceId, table.day] }),
    index("artist_page_day_day_idx").on(table.day),
    check(
      "artist_page_day_numbers_check",
      sql`${table.visitors} >= 0 and ${table.plays} >= 0 and ${table.soundBytes} >= 0`,
    ),
  ],
);
