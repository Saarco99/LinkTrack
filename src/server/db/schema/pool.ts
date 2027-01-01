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
import { REPORT_REASONS } from "../../domain/pool-reports";
import { CURVE_KINDS } from "../../domain/pool-curve";
import { POOL_DOWNLOAD_FILES, POOL_DOWNLOADS } from "../../domain/pool-download";
import type { StoredFeedTotals } from "../../domain/pool-for-you";
import { POOL_NEWS_KINDS } from "../../domain/pool-news";
import type { TestedFeature } from "../../domain/testing";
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
  /** What artists read in a chat; not the name of the account. */
  publicName: text().notNull(),
  role: listenerRole().notNull(),
  /** Ids from domain/genres.ts, checked in the app. */
  genres: text().array().notNull().default([]),
  /** Off: "For you" goes by the genres above alone, and `pool_listen.shown` stays empty. */
  feedLearns: boolean().notNull().default(true),
  /** Agreed not to record or pass on: which text (domain/pool-full-track.ts), and when. */
  promiseVersion: smallint(),
  promisedAt: timestamp({ withTimezone: true }),
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp({ withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

export const poolDownloads = pgEnum("pool_downloads", POOL_DOWNLOADS);
export const poolDownloadFile = pgEnum("pool_download_file", POOL_DOWNLOAD_FILES);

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
    /** The second its short starts at (domain/pool-clip.ts), as the artist chose it. */
    clipStartSeconds: integer().notNull().default(0),
    startsAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    endsAt: timestamp({ withTimezone: true }).notNull(),
    /** Taken out, or tidied up after its end so that the track may come back. */
    closedAt: timestamp({ withTimezone: true }),
    /** It came at once after a stay that few people heard (domain/pool.ts). Only one in a row. */
    secondChance: boolean().notNull().default(false),
    /** Whether a listener may start a chat from it. */
    takesMessages: boolean().notNull().default(true),
    /** Who may download it, and which file. A question gives nobody a file, so it is the start. */
    downloads: poolDownloads().notNull().default("ask"),
    downloadFile: poolDownloadFile().notNull().default("mp3"),
    /** Taken out by an admin, with the reason the artist reads. Only an admin puts it back. */
    removedAt: timestamp({ withTimezone: true }),
    removedReason: text(),
    /** Who agreed to the statement about the rights and AI, at `starts_at`. */
    rightsConfirmedBy: uuid().references(() => user.id, { onDelete: "set null" }),
    /** Which text it was (domain/pool.ts). 1 is about the rights alone. */
    statementVersion: smallint().notNull().default(1),
    // What listeners who left had added, as plain totals: the artist's numbers
    // stay, and nothing about the person does.
    goneListeners: integer().notNull().default(0),
    gonePlays: integer().notNull().default(0),
    goneHeardMost: integer().notNull().default(0),
    goneWentOn: integer().notNull().default(0),
    goneLikes: integer().notNull().default(0),
    goneWouldPlay: integer().notNull().default(0),
    goneDownloaders: integer().notNull().default(0),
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
 * The short of a stay as a small file of its own, made by the worker. It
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
    /** Null when it could not be made; the server then cuts the lighter copy for each listener. */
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

/**
 * The full track of a stay as a lighter file of its own, made by the worker
 * (ADR-0008, section 8). It counts only while it fits the track's present upload.
 */
export const poolCopy = pgTable(
  "pool_copy",
  {
    entryId: uuid().primaryKey(),
    workspaceId: workspaceIdColumn(),
    /** In the address of the file, as with a short. */
    version: uuid().notNull().defaultRandom(),
    /** What it was made from. */
    audioId: uuid().notNull(),
    /** Null when it could not be made, or the upload is as light. The track then plays as without it. */
    storageKey: text(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: "pool_copy_entry_fk",
      columns: [table.workspaceId, table.entryId],
      foreignColumns: [poolEntry.workspaceId, poolEntry.id],
    }).onDelete("cascade"),
    index("pool_copy_audio_id_idx").on(table.audioId),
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
    /** Of these, what came out of the full track and not out of its short. */
    fullBytes: bigint({ mode: "number" }).notNull().default(0),
    /** The longest listen of one visit that day; seeks and pauses are not listening. */
    listenedMs: integer().notNull().default(0),
    /** It played on their screen for a moment, however short. For the order of "For you" alone. */
    shown: boolean().notNull().default(false),
    /** More than 5 seconds of it (domain/listening/play.ts). */
    played: boolean().notNull().default(false),
    /** The furthest milestone in percent: 0, 25, 50, 75 or 100. */
    depth: smallint().notNull().default(0),
    /** Pressed "Full track" in the feed, and heard more than 5 seconds after it. */
    wentOn: boolean().notNull().default(false),
    /** This day's play is in the totals of `pool_entry`: the listener cleared their history since. */
    counted: boolean().notNull().default(false),
    /** The `version` of the curves this person is in already, never what they heard. */
    shortCurve: uuid(),
    fullCurve: uuid(),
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

export const poolCurveKind = pgEnum("pool_curve_kind", CURVE_KINDS);

/** How many people heard each part of a stay's short or full track: plain totals (services/pool-curves.ts). */
export const poolCurve = pgTable(
  "pool_curve",
  {
    entryId: uuid().notNull(),
    workspaceId: workspaceIdColumn(),
    kind: poolCurveKind().notNull(),
    /** Another one for another upload or other 45 seconds, which begin at nothing. */
    version: uuid().notNull().defaultRandom(),
    audioId: uuid().notNull(),
    startMs: integer().notNull(),
    listeners: integer().notNull().default(0),
    heard: integer().array().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.entryId, table.kind] }),
    foreignKey({
      name: "pool_curve_entry_fk",
      columns: [table.workspaceId, table.entryId],
      foreignColumns: [poolEntry.workspaceId, poolEntry.id],
    }).onDelete("cascade"),
  ],
);

/**
 * "Not for me": tracks that one listener's feed leaves out, also when they come
 * back for another stay. No artist learns of it, and it changes no number.
 */
export const poolHidden = pgTable(
  "pool_hidden",
  {
    userId: uuid()
      .notNull()
      .references(() => listenerProfile.userId, { onDelete: "cascade" }),
    workspaceId: workspaceIdColumn(),
    trackId: uuid().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.trackId] }),
    foreignKey({
      name: "pool_hidden_track_fk",
      columns: [table.workspaceId, table.trackId],
      foreignColumns: [track.workspaceId, track.id],
    }).onDelete("cascade"),
    index("pool_hidden_track_id_idx").on(table.trackId),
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
    likedAt: timestamp({ withTimezone: true }),
    wouldPlayAt: timestamp({ withTimezone: true }),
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
      sql`num_nonnulls(${table.likedAt}, ${table.wouldPlayAt}) > 0`,
    ),
  ],
);

/**
 * "Keep": a track that a listener saved for themselves, from one of its stays.
 * Only their own page reads it. No artist learns of it, also not as a number,
 * and it changes no order and no notice.
 */
export const poolKeep = pgTable(
  "pool_keep",
  {
    userId: uuid()
      .notNull()
      .references(() => listenerProfile.userId, { onDelete: "cascade" }),
    entryId: uuid().notNull(),
    workspaceId: workspaceIdColumn(),
    keptAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.entryId] }),
    foreignKey({
      name: "pool_keep_entry_fk",
      columns: [table.workspaceId, table.entryId],
      foreignColumns: [poolEntry.workspaceId, poolEntry.id],
    }).onDelete("cascade"),
    index("pool_keep_entry_id_idx").on(table.entryId),
  ],
);

/**
 * The talk between one listener and one artist (ADR-0008 section 4). It goes
 * with the listener side, with the workspace, and a year after its last message.
 */
export const poolChat = pgTable(
  "pool_chat",
  {
    id: uuid().primaryKey().defaultRandom(),
    workspaceId: workspaceIdColumn(),
    listenerUserId: uuid()
      .notNull()
      .references(() => listenerProfile.userId, { onDelete: "cascade" }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    lastMessageAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    /** The time of the newest message each side has seen. */
    artistReadAt: timestamp({ withTimezone: true }),
    listenerReadAt: timestamp({ withTimezone: true }),
    artistBlockedAt: timestamp({ withTimezone: true }),
    listenerBlockedAt: timestamp({ withTimezone: true }),
    /** While this is set, the artist sees the listener's email address. */
    emailSharedAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    unique("pool_chat_workspace_id_id_key").on(table.workspaceId, table.id),
    unique("pool_chat_workspace_id_listener_key").on(table.workspaceId, table.listenerUserId),
    index("pool_chat_listener_user_id_idx").on(table.listenerUserId),
  ],
);

/**
 * An artist does not want to hear from this account. It outlives the chat: a
 * listener who leaves the pool and joins again cannot start a new one.
 */
export const poolChatBlock = pgTable(
  "pool_chat_block",
  {
    workspaceId: workspaceIdColumn(),
    userId: uuid()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.workspaceId, table.userId] }),
    index("pool_chat_block_user_id_idx").on(table.userId),
  ],
);

export const poolMessage = pgTable(
  "pool_message",
  {
    id: uuid().primaryKey().defaultRandom(),
    chatId: uuid().notNull(),
    workspaceId: workspaceIdColumn(),
    /** Else from the listener. */
    fromArtist: boolean().notNull(),
    /** The track it was written from; null for one from the inbox, and once that stay is deleted. */
    entryId: uuid(),
    /** The same for a track in a private pool, which it does not name (ADR-0012). */
    trackId: uuid(),
    /** Null once an admin deleted the words. Empty in a question for a download without any. */
    body: text(),
    /** The listener asks for a download of that track, once for each stay. */
    asksDownload: boolean().notNull().default(false),
    /** The artist's answer. "Not now" is never told to the listener. */
    allowedAt: timestamp({ withTimezone: true }),
    declinedAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    removedAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    foreignKey({
      name: "pool_message_chat_fk",
      columns: [table.workspaceId, table.chatId],
      foreignColumns: [poolChat.workspaceId, poolChat.id],
    }).onDelete("cascade"),
    // In the database: ON DELETE SET NULL ("entry_id"), which drizzle cannot say.
    foreignKey({
      name: "pool_message_entry_fk",
      columns: [table.workspaceId, table.entryId],
      foreignColumns: [poolEntry.workspaceId, poolEntry.id],
    }).onDelete("set null"),
    // In the database: ON DELETE SET NULL ("track_id").
    foreignKey({
      name: "pool_message_track_fk",
      columns: [table.workspaceId, table.trackId],
      foreignColumns: [track.workspaceId, track.id],
    }).onDelete("set null"),
    unique("pool_message_workspace_id_id_key").on(table.workspaceId, table.id),
    index("pool_message_chat_id_created_at_idx").on(table.chatId, table.createdAt),
    index("pool_message_entry_id_idx").on(table.entryId),
    index("pool_message_track_id_idx").on(table.trackId),
    check("pool_message_about_check", sql`num_nonnulls(${table.entryId}, ${table.trackId}) <= 1`),
    uniqueIndex("pool_message_question_key")
      .on(table.chatId, table.entryId)
      .where(sql`${table.asksDownload}`),
    check(
      "pool_message_question_check",
      sql`case when ${table.asksDownload}
        then not ${table.fromArtist} and num_nonnulls(${table.allowedAt}, ${table.declinedAt}) <= 1
        else num_nonnulls(${table.allowedAt}, ${table.declinedAt}) = 0 end`,
    ),
    check(
      "pool_message_removed_check",
      sql`(${table.body} is null) = (${table.removedAt} is not null)`,
    ),
  ],
);

/**
 * One download of a track in the pool: both sides know of it. It goes with the
 * listener side, with the workspace, and after a year.
 */
export const poolDownload = pgTable(
  "pool_download",
  {
    id: uuid().primaryKey().defaultRandom(),
    workspaceId: workspaceIdColumn(),
    entryId: uuid().notNull(),
    userId: uuid()
      .notNull()
      .references(() => listenerProfile.userId, { onDelete: "cascade" }),
    downloadedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: "pool_download_entry_fk",
      columns: [table.workspaceId, table.entryId],
      foreignColumns: [poolEntry.workspaceId, poolEntry.id],
    }).onDelete("cascade"),
    index("pool_download_entry_id_idx").on(table.entryId),
    index("pool_download_user_id_downloaded_at_idx").on(table.userId, table.downloadedAt),
  ],
);

export const poolNewsKind = pgEnum("pool_news_kind", POOL_NEWS_KINDS);

/** One piece of news for one person (ADR-0008 section 5). Deleted after 60 days. */
export const poolNotification = pgTable(
  "pool_notification",
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: uuid()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    kind: poolNewsKind().notNull(),
    workspaceId: workspaceIdColumn(),
    entryId: uuid().notNull(),
    /** The listener it is about, for news that names one. */
    aboutUserId: uuid().references(() => listenerProfile.userId, { onDelete: "cascade" }),
    /** How many, for news that counts. */
    number: integer(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    readAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    foreignKey({
      name: "pool_notification_entry_fk",
      columns: [table.workspaceId, table.entryId],
      foreignColumns: [poolEntry.workspaceId, poolEntry.id],
    }).onDelete("cascade"),
    // The job may run twice, and tells nobody twice.
    unique("pool_notification_once_key")
      .on(table.userId, table.kind, table.entryId, table.aboutUserId, table.number)
      .nullsNotDistinct(),
    index("pool_notification_entry_id_idx").on(table.entryId),
  ],
);

/**
 * What the artist agreed on the release day form that listeners of the pool may
 * know once the track is out: the notice to those who liked it, and the store
 * buttons in "Saved". Without a row, or without `agreed_at`, they learn
 * nothing.
 */
export const poolOutNow = pgTable(
  "pool_out_now",
  {
    trackId: uuid().primaryKey(),
    workspaceId: workspaceIdColumn(),
    /** The words the form showed. A working title from after the yes stays with the artist. */
    title: text().notNull(),
    artist: text(),
    /** Null again after "Not out yet", or once the box was saved without its tick. */
    agreedAt: timestamp({ withTimezone: true }),
    /** How many got the notice. Kept whatever happens to the release day: nobody gets a second one. */
    told: integer(),
  },
  (table) => [
    foreignKey({
      name: "pool_out_now_track_fk",
      columns: [table.workspaceId, table.trackId],
      foreignColumns: [track.workspaceId, track.id],
    }).onDelete("cascade"),
  ],
);

/** The daily email about the inbox. Without a row it is on, and none was sent yet. */
export const poolInboxEmail = pgTable(
  "pool_inbox_email",
  {
    userId: uuid()
      .primaryKey()
      .references(() => user.id, { onDelete: "cascade" }),
    turnedOffAt: timestamp({ withTimezone: true }),
    lastSentAt: timestamp({ withTimezone: true }),
    /** In the link that turns it off without signing in. It opens nothing else. */
    offKey: uuid().notNull().defaultRandom(),
  },
  (table) => [unique("pool_inbox_email_off_key_key").on(table.offKey)],
);

export const poolReportReason = pgEnum("pool_report_reason", REPORT_REASONS);
export const poolReportDecision = pgEnum("pool_report_decision", ["taken_out", "kept"]);

/** A message in a report, without a name. */
export interface KeptMessage {
  fromArtist: boolean;
  /** Null when an admin had deleted it. */
  body: string | null;
}

/**
 * What a listener reported about a track in the pool, or one side of a chat
 * about a message. The artist of a track never learns who it was. It outlives
 * the reporter's account, without their name: the decision may still be asked
 * about.
 */
export const poolReport = pgTable(
  "pool_report",
  {
    id: uuid().primaryKey().defaultRandom(),
    workspaceId: workspaceIdColumn(),
    /** The stay of the track; null for a message. */
    entryId: uuid(),
    reporterUserId: uuid().references(() => user.id, { onDelete: "set null" }),
    reason: poolReportReason().notNull(),
    words: text(),
    /** About a message in a chat, whose id is null once the chat is gone; else about the track. */
    aboutMessage: boolean().notNull().default(false),
    messageId: uuid(),
    messageFromArtist: boolean(),
    writerUserId: uuid().references(() => user.id, { onDelete: "set null" }),
    /** The words as they were reported, and what was written just before. A listener who leaves takes them along. */
    message: text(),
    messagesBefore: jsonb().$type<KeptMessage[]>(),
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
    // In the database: ON DELETE SET NULL ("message_id"), which drizzle cannot say.
    foreignKey({
      name: "pool_report_message_fk",
      columns: [table.workspaceId, table.messageId],
      foreignColumns: [poolMessage.workspaceId, poolMessage.id],
    }).onDelete("set null"),
    uniqueIndex("pool_report_open_key")
      .on(table.entryId, table.reporterUserId)
      .where(sql`${table.decidedAt} is null and not ${table.aboutMessage}`),
    uniqueIndex("pool_report_open_message_key")
      .on(table.messageId)
      .where(sql`${table.decidedAt} is null and ${table.aboutMessage}`),
    index("pool_report_message_id_idx").on(table.messageId),
    index("pool_report_writer_idx").on(table.writerUserId),
    index("pool_report_entry_id_idx").on(table.entryId),
    index("pool_report_reporter_idx").on(table.reporterUserId, table.createdAt),
    check("pool_report_about_check", sql`${table.aboutMessage} = (${table.entryId} is null)`),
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
 * Who may use the pool while it is for testers only, next to the addresses in
 * POOL_TESTERS. By address, because an admin adds people who have no account
 * yet. Goes when an admin takes it off, or with the account.
 */
export const poolTester = pgTable("pool_tester", {
  /** What the admin log names instead of the address, which it may not hold. */
  id: uuid().primaryKey().defaultRandom(),
  /** In small letters, as accounts have it. */
  email: text().notNull().unique(),
  /** What this person tries. The list was there for the pool alone at first. */
  features: text().array().$type<TestedFeature[]>().notNull().default(["pool"]),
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

/**
 * What the order of "For you" goes by, added up once a day by the worker and
 * without names. One row, or none yet: nothing is lost when it is.
 */
export const poolFeedTotals = pgTable("pool_feed_totals", {
  /** The day (UTC) whose order it is for. It has what people did before that day. */
  day: date({ mode: "string" }).primaryKey(),
  totals: jsonb().$type<StoredFeedTotals>().notNull(),
});
