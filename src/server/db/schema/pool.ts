import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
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
import { user } from "./auth";
import { track } from "./library";
import { workspaceIdColumn } from "./columns";

export const listenerRole = pgEnum("listener_role", [
  "dj",
  "producer",
  "label",
  "press",
  "music_lover",
]);

/**
 * The listener side of an account (ADR-0007). It belongs to the user, not to a
 * workspace, and goes with the account.
 */
export const listenerProfile = pgTable("listener_profile", {
  userId: uuid()
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  /** What artists read next to a comment; not the name of the account. */
  publicName: text().notNull(),
  role: listenerRole().notNull(),
  /** Ids from domain/genres.ts, checked in the app. */
  genres: text().array().notNull().default([]),
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp({ withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

/**
 * One stay of a track in the pool. It is over when `ends_at` has passed, by
 * the database's clock, or when `closed_at` is set; no job is needed for that.
 */
export const poolEntry = pgTable(
  "pool_entry",
  {
    id: uuid().primaryKey().defaultRandom(),
    workspaceId: workspaceIdColumn(),
    trackId: uuid().notNull(),
    /** The track's title on the day it went in: what listeners saw, whatever it is called later. */
    title: text().notNull(),
    /** Ids from domain/genres.ts: the main one first, then up to two more. */
    genres: text().array().notNull(),
    /** The second its best part starts at (domain/pool-clip.ts), as the artist chose it. */
    clipStartSeconds: integer().notNull().default(0),
    startsAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    endsAt: timestamp({ withTimezone: true }).notNull(),
    /** Taken out, or tidied up after its end so that the track may come back. */
    closedAt: timestamp({ withTimezone: true }),
    /** Taken out by an admin, with the reason the artist reads. Only an admin puts it back. */
    removedAt: timestamp({ withTimezone: true }),
    removedReason: text(),
    /** Who said "I made this or have the right to share it", at `starts_at`. */
    rightsConfirmedBy: uuid().references(() => user.id, { onDelete: "set null" }),
    // What listeners who left had added, as plain totals: the artist's numbers
    // stay, and nothing about the person does.
    goneListeners: integer().notNull().default(0),
    gonePlays: integer().notNull().default(0),
    goneHeardMost: integer().notNull().default(0),
    goneLikes: integer().notNull().default(0),
    goneWouldPlay: integer().notNull().default(0),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: "pool_entry_track_fk",
      columns: [table.workspaceId, table.trackId],
      foreignColumns: [track.workspaceId, track.id],
    }).onDelete("cascade"),
    unique("pool_entry_workspace_id_id_key").on(table.workspaceId, table.id),
    uniqueIndex("pool_entry_open_track_key")
      .on(table.trackId)
      .where(sql`${table.closedAt} is null`),
    index("pool_entry_open_ends_at_idx")
      .on(table.endsAt)
      .where(sql`${table.closedAt} is null`),
    index("pool_entry_track_id_idx").on(table.trackId),
    check(
      "pool_entry_removed_check",
      sql`(${table.removedAt} is null) = (${table.removedReason} is null)`,
    ),
    check("pool_entry_clip_start_check", sql`${table.clipStartSeconds} >= 0`),
    check("pool_entry_genres_check", sql`cardinality(${table.genres}) between 1 and 3`),
    check("pool_entry_time_check", sql`${table.endsAt} > ${table.startsAt}`),
  ],
);

/**
 * The best part of a stay as a small file of its own, made by the worker. It
 * counts only while it fits the stay's start and the track's present upload.
 */
export const poolClip = pgTable(
  "pool_clip",
  {
    entryId: uuid().primaryKey(),
    workspaceId: workspaceIdColumn(),
    /** In the address of the file: a new file never answers for an older one. */
    version: uuid().notNull().defaultRandom(),
    /** What it was cut from, and where. */
    audioId: uuid().notNull(),
    startSeconds: integer().notNull(),
    /** Null when it could not be made; the feed then plays the lighter copy from there. */
    storageKey: text(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: "pool_clip_entry_fk",
      columns: [table.workspaceId, table.entryId],
      foreignColumns: [poolEntry.workspaceId, poolEntry.id],
    }).onDelete("cascade"),
    index("pool_clip_audio_id_idx").on(table.audioId),
  ],
);

/** What one listener got of one stay on one day (UTC). It goes with the listener side. */
export const poolListen = pgTable(
  "pool_listen",
  {
    entryId: uuid().notNull(),
    workspaceId: workspaceIdColumn(),
    userId: uuid()
      .notNull()
      .references(() => listenerProfile.userId, { onDelete: "cascade" }),
    day: date({ mode: "string" }).notNull(),
    bytesServed: bigint({ mode: "number" }).notNull().default(0),
    /** The longest listen of one visit that day; seeks and pauses are not listening. */
    listenedMs: integer().notNull().default(0),
    /** More than 5 seconds of it (domain/listening/play.ts). */
    played: boolean().notNull().default(false),
    /** The furthest milestone in percent: 0, 25, 50, 75 or 100. */
    depth: smallint().notNull().default(0),
    /** This day's play is in the totals of `pool_entry`: the listener cleared their history since. */
    counted: boolean().notNull().default(false),
  },
  (table) => [
    primaryKey({ columns: [table.entryId, table.userId, table.day] }),
    foreignKey({
      name: "pool_listen_entry_fk",
      columns: [table.workspaceId, table.entryId],
      foreignColumns: [poolEntry.workspaceId, poolEntry.id],
    }).onDelete("cascade"),
    index("pool_listen_entry_id_day_idx").on(table.entryId, table.day),
    index("pool_listen_user_id_day_idx").on(table.userId, table.day),
    index("pool_listen_unplayed_day_idx")
      .on(table.day)
      .where(sql`not ${table.played}`),
  ],
);

/**
 * What a listener did with one stay of a track, besides hearing it. Nothing
 * left of it, no row. It goes with the listener side.
 */
export const poolReaction = pgTable(
  "pool_reaction",
  {
    entryId: uuid().notNull(),
    workspaceId: workspaceIdColumn(),
    userId: uuid()
      .notNull()
      .references(() => listenerProfile.userId, { onDelete: "cascade" }),
    /** What the artist's page names the comment by, in place of the account. */
    id: uuid().notNull().defaultRandom(),
    likedAt: timestamp({ withTimezone: true }),
    wouldPlayAt: timestamp({ withTimezone: true }),
    /** "Let this artist contact me": while this is set, the artist sees the email address. */
    contactAt: timestamp({ withTimezone: true }),
    /** For the artist only, with the listener's name. */
    comment: text(),
    commentedAt: timestamp({ withTimezone: true }),
    /** An admin deleted the comment; no other one can take its place on this stay. */
    commentRemovedAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    primaryKey({ columns: [table.entryId, table.userId] }),
    foreignKey({
      name: "pool_reaction_entry_fk",
      columns: [table.workspaceId, table.entryId],
      foreignColumns: [poolEntry.workspaceId, poolEntry.id],
    }).onDelete("cascade"),
    index("pool_reaction_user_id_idx").on(table.userId),
    check(
      "pool_reaction_not_empty_check",
      sql`num_nonnulls(${table.likedAt}, ${table.wouldPlayAt}, ${table.contactAt}, ${table.comment}, ${table.commentRemovedAt}) > 0`,
    ),
    check(
      "pool_reaction_comment_check",
      sql`(${table.comment} is null) = (${table.commentedAt} is null)`,
    ),
    unique("pool_reaction_id_key").on(table.id),
  ],
);

export const poolReportReason = pgEnum("pool_report_reason", [
  "not_theirs",
  "illegal",
  "misleading",
  "other",
]);
export const poolReportDecision = pgEnum("pool_report_decision", ["taken_out", "kept"]);

/**
 * What a listener reported about a track in the pool. The artist never learns
 * who it was. It outlives the reporter's account, without their name: the
 * decision may still be asked about.
 */
export const poolReport = pgTable(
  "pool_report",
  {
    id: uuid().primaryKey().defaultRandom(),
    workspaceId: workspaceIdColumn(),
    entryId: uuid().notNull(),
    reporterUserId: uuid().references(() => user.id, { onDelete: "set null" }),
    reason: poolReportReason().notNull(),
    words: text(),
    /** About a comment to the artist, reported by the artist; else about the track. */
    aboutComment: boolean().notNull().default(false),
    /** Who wrote that comment, and its words as they were reported. Both go when the listener leaves. */
    commentUserId: uuid().references(() => user.id, { onDelete: "set null" }),
    comment: text(),
    decision: poolReportDecision(),
    decidedAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: "pool_report_entry_fk",
      columns: [table.workspaceId, table.entryId],
      foreignColumns: [poolEntry.workspaceId, poolEntry.id],
    }).onDelete("cascade"),
    uniqueIndex("pool_report_open_key")
      .on(table.entryId, table.reporterUserId)
      .where(sql`${table.decidedAt} is null and not ${table.aboutComment}`),
    uniqueIndex("pool_report_open_comment_key")
      .on(table.entryId, table.commentUserId)
      .where(sql`${table.decidedAt} is null and ${table.aboutComment}`),
    index("pool_report_comment_user_idx").on(table.commentUserId),
    index("pool_report_entry_id_idx").on(table.entryId),
    index("pool_report_reporter_idx").on(table.reporterUserId, table.createdAt),
    check(
      "pool_report_decided_check",
      sql`(${table.decision} is null) = (${table.decidedAt} is null)`,
    ),
  ],
);

/**
 * An account that may not use the pool, as an artist or as a listener. The
 * rest of LinkTrack stays open to it.
 */
export const poolBlock = pgTable("pool_block", {
  userId: uuid()
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  /** The person reads this. */
  reason: text().notNull(),
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
});

/**
 * The points of a stay for the Top 10, worked out every hour. The places come
 * from them when somebody looks, so a track that left the pool is in no list.
 * Nothing is lost when these rows are.
 */
export const poolChart = pgTable(
  "pool_chart",
  {
    entryId: uuid().primaryKey(),
    workspaceId: workspaceIdColumn(),
    points: integer().notNull(),
    workedOutAt: timestamp({ withTimezone: true }).notNull(),
  },
  (table) => [
    foreignKey({
      name: "pool_chart_entry_fk",
      columns: [table.workspaceId, table.entryId],
      foreignColumns: [poolEntry.workspaceId, poolEntry.id],
    }).onDelete("cascade"),
  ],
);
