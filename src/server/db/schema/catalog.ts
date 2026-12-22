import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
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
import { timestamps, workspaceIdColumn } from "./columns";
import { contactTier } from "./contacts";
import { track } from "./library";
import { catalogLink, listenEventType, uaClass, willPlay } from "./listening";
import { workspace } from "./workspace";

/*
 * The artist's catalog (Pro and Max): one set of tracks per workspace, and one
 * lasting private page per contact. Its numbers live here, apart from the
 * listening tables, so they never add to a campaign's (decision 2026-12-22).
 */

export const catalogAudience = pgEnum("catalog_audience", ["everyone", "chosen"]);
export const catalogDownload = pgEnum("catalog_download", ["off", "on", "after_answer"]);

/** The workspace's catalog settings; kept when the plan ends, shown again with it. */
export const catalog = pgTable(
  "catalog",
  {
    workspaceId: uuid()
      .primaryKey()
      .references(() => workspace.id, { onDelete: "cascade" }),
    /** First emails carry the person's catalog link. */
    inEmails: boolean().notNull().default(false),
    audience: catalogAudience().notNull().default("everyone"),
    /** With "chosen": contacts on any of these lists (tags) … */
    audienceLists: text()
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    /** … or with any of these tiers. */
    audienceTiers: contactTier()
      .array()
      .notNull()
      .default(sql`'{}'::contact_tier[]`),
    /** The page heading, the track list heading and the email line (domain/catalog.ts). */
    words: jsonb().notNull().default({}),
    ...timestamps,
  },
  (table) => [check("catalog_words_check", sql`jsonb_typeof(${table.words}) = 'object'`)],
);

export const catalogTrack = pgTable(
  "catalog_track",
  {
    workspaceId: workspaceIdColumn(),
    trackId: uuid().notNull(),
    position: integer().notNull(),
    download: catalogDownload().notNull().default("off"),
    /** When it joined the catalog: newer than a person's last visit shows "New". */
    addedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ name: "catalog_track_pkey", columns: [table.workspaceId, table.trackId] }),
    foreignKey({
      name: "catalog_track_track_fk",
      columns: [table.workspaceId, table.trackId],
      foreignColumns: [track.workspaceId, track.id],
    }).onDelete("cascade"),
    check("catalog_track_position_check", sql`${table.position} >= 1`),
  ],
);

/** Created on the first valid beacon, never on a plain GET, like `listen_session`. */
export const catalogSession = pgTable(
  "catalog_session",
  {
    id: uuid().primaryKey(),
    workspaceId: workspaceIdColumn(),
    catalogLinkId: uuid().notNull(),
    startedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    uaClass: uaClass().notNull().default("unknown"),
    ipHash: text(),
    listenedMs: integer().notNull().default(0),
    lastSeenAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique("catalog_session_workspace_id_id_key").on(table.workspaceId, table.id),
    foreignKey({
      name: "catalog_session_catalog_link_fk",
      columns: [table.workspaceId, table.catalogLinkId],
      foreignColumns: [catalogLink.workspaceId, catalogLink.id],
    }).onDelete("cascade"),
    index("catalog_session_catalog_link_id_started_at_idx").on(
      table.catalogLinkId,
      table.startedAt,
    ),
    check("catalog_session_listened_ms_check", sql`${table.listenedMs} >= 0`),
  ],
);

/** One visit's listening to one track of the catalog. */
export const catalogSessionTrack = pgTable(
  "catalog_session_track",
  {
    workspaceId: workspaceIdColumn(),
    catalogSessionId: uuid().notNull(),
    trackId: uuid().notNull(),
    listenedMs: integer().notNull().default(0),
  },
  (table) => [
    primaryKey({
      name: "catalog_session_track_pkey",
      columns: [table.catalogSessionId, table.trackId],
    }),
    foreignKey({
      name: "catalog_session_track_catalog_session_fk",
      columns: [table.workspaceId, table.catalogSessionId],
      foreignColumns: [catalogSession.workspaceId, catalogSession.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "catalog_session_track_track_fk",
      columns: [table.workspaceId, table.trackId],
      foreignColumns: [track.workspaceId, track.id],
    }).onDelete("cascade"),
    check("catalog_session_track_listened_ms_check", sql`${table.listenedMs} >= 0`),
  ],
);

export const catalogEvent = pgTable(
  "catalog_event",
  {
    id: bigint({ mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    workspaceId: workspaceIdColumn(),
    catalogSessionId: uuid().notNull(),
    type: listenEventType().notNull(),
    /** Null: the page itself. */
    trackId: uuid(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: "catalog_event_catalog_session_fk",
      columns: [table.workspaceId, table.catalogSessionId],
      foreignColumns: [catalogSession.workspaceId, catalogSession.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "catalog_event_track_fk",
      columns: [table.workspaceId, table.trackId],
      foreignColumns: [track.workspaceId, track.id],
    }).onDelete("cascade"),
    // Milestones count once per visit and track; the database drops repeats.
    uniqueIndex("catalog_event_once_per_session_key")
      .on(table.catalogSessionId, table.type)
      .where(sql`${table.type} not in ('download', 'feedback') and ${table.trackId} is null`),
    uniqueIndex("catalog_event_once_per_session_track_key")
      .on(table.catalogSessionId, table.trackId, table.type)
      .where(sql`${table.type} not in ('download', 'feedback') and ${table.trackId} is not null`),
    index("catalog_event_catalog_session_id_created_at_idx").on(
      table.catalogSessionId,
      table.createdAt,
    ),
  ],
);

/** What one person did with one catalog track. Outlives visits, and the track leaving the catalog. */
export const catalogLinkTrack = pgTable(
  "catalog_link_track",
  {
    workspaceId: workspaceIdColumn(),
    catalogLinkId: uuid().notNull(),
    trackId: uuid().notNull(),
    plays: integer().notNull().default(0),
    maxDepthPercent: smallint().notNull().default(0),
    listenedMs: bigint({ mode: "number" }).notNull().default(0),
    completedAt: timestamp({ withTimezone: true }),
    downloads: integer().notNull().default(0),
    willPlay: willPlay(),
    answeredAt: timestamp({ withTimezone: true }),
    ...timestamps,
  },
  (table) => [
    primaryKey({
      name: "catalog_link_track_pkey",
      columns: [table.catalogLinkId, table.trackId],
    }),
    foreignKey({
      name: "catalog_link_track_catalog_link_fk",
      columns: [table.workspaceId, table.catalogLinkId],
      foreignColumns: [catalogLink.workspaceId, catalogLink.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "catalog_link_track_track_fk",
      columns: [table.workspaceId, table.trackId],
      foreignColumns: [track.workspaceId, track.id],
    }).onDelete("cascade"),
    index("catalog_link_track_workspace_id_track_id_idx").on(table.workspaceId, table.trackId),
    check(
      "catalog_link_track_max_depth_percent_check",
      sql`${table.maxDepthPercent} between 0 and 100`,
    ),
    check(
      "catalog_link_track_counters_check",
      sql`${table.plays} >= 0 and ${table.downloads} >= 0 and ${table.listenedMs} >= 0`,
    ),
  ],
);
