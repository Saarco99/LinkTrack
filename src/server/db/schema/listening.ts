import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  doublePrecision,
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
import { campaignRecipient, message } from "./campaigns";
import { timestamps, workspaceIdColumn } from "./columns";
import { track } from "./library";
import { workspace } from "./workspace";

export const willPlay = pgEnum("will_play", ["yes", "maybe", "no"]);

export const listenLink = pgTable(
  "listen_link",
  {
    id: uuid().primaryKey().defaultRandom(),
    workspaceId: workspaceIdColumn(),
    campaignRecipientId: uuid().notNull(),
    /** When the latest token was issued; null until the first one is. */
    tokenIssuedAt: timestamp({ withTimezone: true }),
    expiresAt: timestamp({ withTimezone: true }),
    revokedAt: timestamp({ withTimezone: true }),
    allowDownload: boolean().notNull().default(false),
    /**
     * Listening visits with a play that the link allows; null means no limit.
     * Set per recipient, starting from the campaign's default.
     */
    playLimit: integer(),
    // Aggregates, updated with each accepted event. They outlive raw events.
    // On a link to a release they are its totals: plays counts visits that
    // played any of its tracks (so a play limit still counts visits), depth is
    // the average over the tracks, and completed means every track was heard.
    firstViewedAt: timestamp({ withTimezone: true }),
    lastActivityAt: timestamp({ withTimezone: true }),
    sessions: integer().notNull().default(0),
    plays: integer().notNull().default(0),
    maxDepthPercent: smallint().notNull().default(0),
    listenedMs: bigint({ mode: "number" }).notNull().default(0),
    completedAt: timestamp({ withTimezone: true }),
    /**
     * First press on the link to the track on SoundCloud. It counts as an open,
     * never as a play: what happens on soundcloud.com is not visible here.
     */
    soundcloudOpenedAt: timestamp({ withTimezone: true }),
    downloads: integer().notNull().default(0),
    ...timestamps,
  },
  (table) => [
    unique("listen_link_workspace_id_id_key").on(table.workspaceId, table.id),
    unique("listen_link_campaign_recipient_id_key").on(table.campaignRecipientId),
    foreignKey({
      name: "listen_link_campaign_recipient_fk",
      columns: [table.workspaceId, table.campaignRecipientId],
      foreignColumns: [campaignRecipient.workspaceId, campaignRecipient.id],
    }).onDelete("cascade"),
    check("listen_link_max_depth_percent_check", sql`${table.maxDepthPercent} between 0 and 100`),
    check(
      "listen_link_counters_check",
      sql`${table.sessions} >= 0 and ${table.plays} >= 0 and ${table.downloads} >= 0 and ${table.listenedMs} >= 0`,
    ),
    check("listen_link_play_limit_check", sql`${table.playLimit} between 1 and 100`),
  ],
);

/**
 * Every token issued for a link, one per delivered message (ADR-0003 §5).
 * Only the SHA-256 of each token is stored. A later message (a follow-up, a
 * retry) adds a token and never replaces one, so the listening and opt-out
 * links in every email the recipient already has keep working; the link's
 * own expiry and revocation still apply to all of them.
 */
export const listenLinkToken = pgTable(
  "listen_link_token",
  {
    id: uuid().primaryKey().defaultRandom(),
    workspaceId: workspaceIdColumn(),
    listenLinkId: uuid().notNull(),
    tokenHash: text().notNull(),
    /** The message the token was issued for; null for tokens from before 0011. */
    messageId: uuid(),
    issuedAt: timestamp({ withTimezone: true }).notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique("listen_link_token_token_hash_key").on(table.tokenHash),
    foreignKey({
      name: "listen_link_token_listen_link_fk",
      columns: [table.workspaceId, table.listenLinkId],
      foreignColumns: [listenLink.workspaceId, listenLink.id],
    }).onDelete("cascade"),
    // Migration 0011 sets only message_id to null (ON DELETE SET NULL
    // ("message_id")): the token outlives a deleted message and stays valid.
    foreignKey({
      name: "listen_link_token_message_fk",
      columns: [table.workspaceId, table.messageId],
      foreignColumns: [message.workspaceId, message.id],
    }).onDelete("set null"),
    index("listen_link_token_listen_link_id_idx").on(table.listenLinkId),
  ],
);

export const uaClass = pgEnum("ua_class", ["desktop", "mobile", "tablet", "unknown"]);

/** Created on the first valid beacon, never on a plain GET (ADR-0002, ADR-0003 §5). */
export const listenSession = pgTable(
  "listen_session",
  {
    /** The random part of the signed session id handed to the page. */
    id: uuid().primaryKey(),
    workspaceId: workspaceIdColumn(),
    listenLinkId: uuid().notNull(),
    startedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    uaClass: uaClass().notNull().default("unknown"),
    /** HMAC of the IP under a daily key; never reversible, never linkable across days. */
    ipHash: text(),
    listenedMs: integer().notNull().default(0),
    /**
     * Which parts of the track this visit really heard, as checked runs
     * ([startMs, endMs, passes]; see domain/listening/heard.ts), for the
     * listening heat map. Null until something played.
     */
    heard: jsonb().$type<(readonly [number, number, number])[]>(),
    lastSeenAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique("listen_session_workspace_id_id_key").on(table.workspaceId, table.id),
    foreignKey({
      name: "listen_session_listen_link_fk",
      columns: [table.workspaceId, table.listenLinkId],
      foreignColumns: [listenLink.workspaceId, listenLink.id],
    }).onDelete("cascade"),
    index("listen_session_listen_link_id_started_at_idx").on(table.listenLinkId, table.startedAt),
    // Retention deletes old sessions per workspace; events go with them.
    index("listen_session_workspace_id_started_at_idx").on(table.workspaceId, table.startedAt),
    check("listen_session_listened_ms_check", sql`${table.listenedMs} >= 0`),
  ],
);

/**
 * What one recipient did with one track of a release. A link to a single
 * track has no such rows: its numbers are the link's own. Like those, they
 * outlive raw visits.
 */
export const listenLinkTrack = pgTable(
  "listen_link_track",
  {
    workspaceId: workspaceIdColumn(),
    listenLinkId: uuid().notNull(),
    trackId: uuid().notNull(),
    /** Visits that played this track. */
    plays: integer().notNull().default(0),
    maxDepthPercent: smallint().notNull().default(0),
    listenedMs: bigint({ mode: "number" }).notNull().default(0),
    completedAt: timestamp({ withTimezone: true }),
    downloads: integer().notNull().default(0),
    /** "Will you play it?" for this track. The best one is copied to `feedback`. */
    willPlay: willPlay(),
    ...timestamps,
  },
  (table) => [
    primaryKey({
      name: "listen_link_track_pkey",
      columns: [table.listenLinkId, table.trackId],
    }),
    foreignKey({
      name: "listen_link_track_listen_link_fk",
      columns: [table.workspaceId, table.listenLinkId],
      foreignColumns: [listenLink.workspaceId, listenLink.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "listen_link_track_track_fk",
      columns: [table.workspaceId, table.trackId],
      foreignColumns: [track.workspaceId, track.id],
    }).onDelete("cascade"),
    index("listen_link_track_workspace_id_track_id_idx").on(table.workspaceId, table.trackId),
    check(
      "listen_link_track_max_depth_percent_check",
      sql`${table.maxDepthPercent} between 0 and 100`,
    ),
    check(
      "listen_link_track_counters_check",
      sql`${table.plays} >= 0 and ${table.downloads} >= 0 and ${table.listenedMs} >= 0`,
    ),
  ],
);

/** One visit's listening to one track of a release; it goes with the visit. */
export const listenSessionTrack = pgTable(
  "listen_session_track",
  {
    workspaceId: workspaceIdColumn(),
    listenSessionId: uuid().notNull(),
    trackId: uuid().notNull(),
    listenedMs: integer().notNull().default(0),
    /** As `listen_session.heard`, for this track. */
    heard: jsonb().$type<(readonly [number, number, number])[]>(),
  },
  (table) => [
    primaryKey({
      name: "listen_session_track_pkey",
      columns: [table.listenSessionId, table.trackId],
    }),
    foreignKey({
      name: "listen_session_track_listen_session_fk",
      columns: [table.workspaceId, table.listenSessionId],
      foreignColumns: [listenSession.workspaceId, listenSession.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "listen_session_track_track_fk",
      columns: [table.workspaceId, table.trackId],
      foreignColumns: [track.workspaceId, track.id],
    }).onDelete("cascade"),
    index("listen_session_track_workspace_id_track_id_idx").on(table.workspaceId, table.trackId),
    check("listen_session_track_listened_ms_check", sql`${table.listenedMs} >= 0`),
  ],
);

export const listenEventType = pgEnum("listen_event_type", [
  "page_view",
  "play_start",
  "progress_25",
  "progress_50",
  "progress_75",
  "complete",
  "download",
  "feedback",
  "soundcloud_open",
]);

export const listenEvent = pgTable(
  "listen_event",
  {
    id: bigint({ mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    workspaceId: workspaceIdColumn(),
    listenSessionId: uuid().notNull(),
    type: listenEventType().notNull(),
    /** The track of a release it happened on. Null: the page, or a single-track link. */
    trackId: uuid(),
    positionMs: integer(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: "listen_event_listen_session_fk",
      columns: [table.workspaceId, table.listenSessionId],
      foreignColumns: [listenSession.workspaceId, listenSession.id],
    }).onDelete("cascade"),
    // Milestones count once per session; the database drops repeats. Written
    // as the events that may repeat, so a new once-per-session type needs no
    // change here: Postgres cannot use an enum value in the transaction that
    // adds it.
    uniqueIndex("listen_event_once_per_session_key")
      .on(table.listenSessionId, table.type)
      .where(sql`${table.type} not in ('download', 'feedback') and ${table.trackId} is null`),
    // In a release, once per session and track.
    uniqueIndex("listen_event_once_per_session_track_key")
      .on(table.listenSessionId, table.trackId, table.type)
      .where(sql`${table.type} not in ('download', 'feedback') and ${table.trackId} is not null`),
    foreignKey({
      name: "listen_event_track_fk",
      columns: [table.workspaceId, table.trackId],
      foreignColumns: [track.workspaceId, track.id],
    }).onDelete("cascade"),
    index("listen_event_listen_session_id_created_at_idx").on(
      table.listenSessionId,
      table.createdAt,
    ),
    check("listen_event_position_ms_check", sql`${table.positionMs} >= 0`),
  ],
);

export const feedback = pgTable(
  "feedback",
  {
    id: uuid().primaryKey().defaultRandom(),
    workspaceId: workspaceIdColumn(),
    listenLinkId: uuid().notNull(),
    rating: smallint(),
    /** For a release: the best answer given for any of its tracks. */
    willPlay: willPlay(),
    /** The track of a release they liked best; null for a single track. */
    favoriteTrackId: uuid(),
    preferredVersion: text(),
    comment: text(),
    /** Consent to appear on the artist's public support list. */
    publicCredit: boolean().notNull().default(false),
    creditName: text(),
    /**
     * The consent also covers the rating, answer and comment. False for credits
     * given before 2026-12-19, when the form asked about the name only.
     */
    publicQuote: boolean().notNull().default(false),
    ...timestamps,
  },
  (table) => [
    unique("feedback_listen_link_id_key").on(table.listenLinkId),
    foreignKey({
      name: "feedback_listen_link_fk",
      columns: [table.workspaceId, table.listenLinkId],
      foreignColumns: [listenLink.workspaceId, listenLink.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "feedback_favorite_track_fk",
      columns: [table.workspaceId, table.favoriteTrackId],
      foreignColumns: [track.workspaceId, track.id],
    }),
    check("feedback_rating_check", sql`${table.rating} between 1 and 5`),
    check("feedback_comment_length_check", sql`char_length(${table.comment}) <= 2000`),
  ],
);

export const questionKind = pgEnum("question_kind", ["text", "choice"]);

/**
 * A recipient's answer to one of the artist's own questions (listening_extras).
 * It keeps a copy of the question as it was asked, so editing or removing the
 * question later changes nothing here. Personal data: it goes with the link,
 * and erasing the contact deletes it.
 */
export const feedbackAnswer = pgTable(
  "feedback_answer",
  {
    id: uuid().primaryKey().defaultRandom(),
    workspaceId: workspaceIdColumn(),
    listenLinkId: uuid().notNull(),
    /** The question's own id, which stays the same when its words change. */
    questionId: uuid().notNull(),
    questionText: text().notNull(),
    questionKind: questionKind().notNull(),
    /** The question's place on the page when answered (0–2), for the report's column order. */
    position: smallint().notNull(),
    answer: text().notNull(),
    ...timestamps,
  },
  (table) => [
    unique("feedback_answer_link_question_key").on(table.listenLinkId, table.questionId),
    foreignKey({
      name: "feedback_answer_listen_link_fk",
      columns: [table.workspaceId, table.listenLinkId],
      foreignColumns: [listenLink.workspaceId, listenLink.id],
    }).onDelete("cascade"),
    check(
      "feedback_answer_length_check",
      sql`char_length(${table.answer}) between 1 and 300 and char_length(${table.questionText}) between 1 and 200`,
    ),
    check("feedback_answer_position_check", sql`${table.position} between 0 and 2`),
  ],
);

/**
 * The inaudible mark in one person's downloads of one track. It is random, so
 * a leaked file tells a stranger nothing; only this row says whose copy it
 * was, and it goes with the link.
 */
export const downloadMark = pgTable(
  "download_mark",
  {
    id: uuid().primaryKey().defaultRandom(),
    workspaceId: workspaceIdColumn(),
    listenLinkId: uuid().notNull(),
    trackId: uuid().notNull(),
    /** 16 random bytes as lowercase hex, the form audiowmark takes and gives. */
    mark: text().notNull(),
    /**
     * Five hex digits, for a mark in a few short windows of the track. Null on
     * copies from before those, which carry `mark` from start to end.
     */
    shortMark: text(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    /** Null until someone other than the artist downloads the file. */
    firstDownloadedAt: timestamp({ withTimezone: true }),
    lastDownloadedAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    unique("download_mark_mark_key").on(table.mark),
    // A million short marks are too few for the whole server, and each
    // workspace has its own key, so no other workspace can read them anyway.
    unique("download_mark_workspace_id_short_mark_key").on(table.workspaceId, table.shortMark),
    unique("download_mark_listen_link_id_track_id_key").on(table.listenLinkId, table.trackId),
    foreignKey({
      name: "download_mark_listen_link_fk",
      columns: [table.workspaceId, table.listenLinkId],
      foreignColumns: [listenLink.workspaceId, listenLink.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "download_mark_track_fk",
      columns: [table.workspaceId, table.trackId],
      foreignColumns: [track.workspaceId, track.id],
    }).onDelete("cascade"),
    index("download_mark_workspace_id_track_id_idx").on(table.workspaceId, table.trackId),
    check("download_mark_mark_check", sql`${table.mark} ~ '^[0-9a-f]{32}$'`),
    check("download_mark_short_mark_check", sql`${table.shortMark} ~ '^[0-9a-f]{5}$'`),
  ],
);

/**
 * Where the short marks of one audio file are, kept for as long as the track:
 * a leak can turn up long after the artist replaced or removed the file.
 */
export const markPlan = pgTable(
  "mark_plan",
  {
    id: uuid().primaryKey().defaultRandom(),
    workspaceId: workspaceIdColumn(),
    trackId: uuid().notNull(),
    /** The upload's storage key, or the SHA-256 of a file fetched from a link. */
    audio: text().notNull(),
    seconds: doublePrecision().notNull(),
    /** Starts of the marked windows in seconds; see MarkPlan. */
    sets: jsonb().$type<number[][]>().notNull(),
    /** The file's loudness over time, one byte for each 50 ms, in base64. */
    outline: text().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique("mark_plan_workspace_id_track_id_audio_key").on(
      table.workspaceId,
      table.trackId,
      table.audio,
    ),
    foreignKey({
      name: "mark_plan_track_fk",
      columns: [table.workspaceId, table.trackId],
      foreignColumns: [track.workspaceId, track.id],
    }).onDelete("cascade"),
  ],
);

/** The secret that hides and reads a workspace's marks, encrypted like other secrets. */
export const watermarkKey = pgTable(
  "watermark_key",
  {
    id: uuid().primaryKey().defaultRandom(),
    workspaceId: uuid()
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    keyEncrypted: text().notNull(),
    ...timestamps,
  },
  (table) => [unique("watermark_key_workspace_id_key").on(table.workspaceId)],
);
