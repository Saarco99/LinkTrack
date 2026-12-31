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
import { QUESTION_KINDS } from "../../domain/page-questions";
import { campaignRecipient, message } from "./campaigns";
import { contact, suppressionChannel } from "./contacts";
import { timestamps, workspaceIdColumn } from "./columns";
import { track } from "./library";
import { listenerProfile } from "./pool";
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
    // Deleting a message looks up its tokens, to keep them without it.
    index("listen_link_token_message_id_idx").on(table.messageId),
  ],
);

/**
 * One-way codes of the addresses an erased contact got messages at, so that
 * they can still opt out with the link the row belongs to: a listening link,
 * or their catalog link. The catalog link itself goes with the contact, so
 * only the hash of its token is left, here. Read for nothing else, and gone
 * once that address opts out or the listening link is deleted
 * (`services/erased-addresses.ts`).
 * No date on purpose: it would match the erasure's audit entry.
 */
export const erasedAddress = pgTable(
  "erased_address",
  {
    id: uuid().primaryKey().defaultRandom(),
    workspaceId: workspaceIdColumn(),
    /** Exactly one of the two is set. */
    listenLinkId: uuid(),
    catalogTokenHash: text(),
    channel: suppressionChannel().notNull(),
    valueHmac: text().notNull(),
  },
  (table) => [
    unique("erased_address_listen_link_id_channel_value_hmac_key").on(
      table.listenLinkId,
      table.channel,
      table.valueHmac,
    ),
    unique("erased_address_catalog_token_hash_channel_value_hmac_key").on(
      table.catalogTokenHash,
      table.channel,
      table.valueHmac,
    ),
    check(
      "erased_address_link_check",
      sql`(${table.listenLinkId} is null) <> (${table.catalogTokenHash} is null)`,
    ),
    foreignKey({
      name: "erased_address_listen_link_fk",
      columns: [table.workspaceId, table.listenLinkId],
      foreignColumns: [listenLink.workspaceId, listenLink.id],
    }).onDelete("cascade"),
    index("erased_address_workspace_id_value_hmac_idx").on(table.workspaceId, table.valueHmac),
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
    /**
     * How long the sound was that `heard` is about. A track can be heard as
     * its upload, its SoundCloud link or an earlier file. Null on visits from
     * before this was kept.
     */
    heardLengthMs: integer(),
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
    /** As `listen_session.heard_length_ms`, for this track. */
    heardLengthMs: integer(),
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
    // Home's latest activity: the newest events of a workspace. Nulls first
    // is what `order by ... desc` means; Drizzle's default of nulls last
    // would leave Postgres sorting every event.
    index("listen_event_workspace_id_created_at_id_idx").on(
      table.workspaceId,
      table.createdAt.desc().nullsFirst(),
      table.id.desc().nullsFirst(),
    ),
    check("listen_event_position_ms_check", sql`${table.positionMs} >= 0`),
  ],
);

/**
 * A press on a store button of an "Out now" page: an open of a public link,
 * never a play. Once per visit and store; `store` is the button's name at
 * the time, so the counts read as the recipient saw them. Kept apart from
 * listen_event so no play count can ever include it.
 */
export const releaseClick = pgTable(
  "release_click",
  {
    id: bigint({ mode: "number" }).primaryKey().generatedAlwaysAsIdentity(),
    workspaceId: workspaceIdColumn(),
    listenLinkId: uuid().notNull(),
    listenSessionId: uuid().notNull(),
    trackId: uuid().notNull(),
    store: text().notNull(),
    /**
     * The pressed button's link, which the counts go by: a renamed button
     * keeps its count, and same-named buttons stay apart. Null on presses
     * recorded before 2026-12-23, which go by name.
     */
    url: text(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: "release_click_listen_link_fk",
      columns: [table.workspaceId, table.listenLinkId],
      foreignColumns: [listenLink.workspaceId, listenLink.id],
    }).onDelete("cascade"),
    // Raw like listen_event: it goes with the visit.
    foreignKey({
      name: "release_click_listen_session_fk",
      columns: [table.workspaceId, table.listenSessionId],
      foreignColumns: [listenSession.workspaceId, listenSession.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "release_click_track_fk",
      columns: [table.workspaceId, table.trackId],
      foreignColumns: [track.workspaceId, track.id],
    }).onDelete("cascade"),
    // Once per visit and button: by link, or by name for the older presses.
    uniqueIndex("release_click_listen_session_id_url_key")
      .on(table.listenSessionId, table.url)
      .where(sql`${table.url} is not null`),
    uniqueIndex("release_click_listen_session_id_store_key")
      .on(table.listenSessionId, table.store)
      .where(sql`${table.url} is null`),
    index("release_click_workspace_id_track_id_idx").on(table.workspaceId, table.trackId),
    index("release_click_listen_link_id_idx").on(table.listenLinkId),
    check("release_click_store_check", sql`char_length(${table.store}) between 1 and 40`),
    check("release_click_url_check", sql`char_length(${table.url}) between 1 and 2000`),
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
    /**
     * The question above the comment box when the comment was sent, usual text
     * included. Null without a comment, and for feedback from before 2026-12-27.
     */
    commentQuestion: text(),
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
    unique("feedback_workspace_id_id_key").on(table.workspaceId, table.id),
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

export const questionKind = pgEnum("question_kind", QUESTION_KINDS);

/**
 * An answer to one of the artist's own questions (domain/page-questions.ts).
 * It holds the question as the person read it and names no version, so
 * changing or deleting questions later changes nothing here. The text is what
 * makes it the same question: answering it again replaces the answer.
 */
export const feedbackAnswer = pgTable(
  "feedback_answer",
  {
    id: uuid().primaryKey().defaultRandom(),
    workspaceId: workspaceIdColumn(),
    feedbackId: uuid().notNull(),
    kind: questionKind().notNull(),
    question: text().notNull(),
    /** `yes`, `maybe` or `no`; the text of the chosen button; or what they wrote. */
    answer: text().notNull(),
    ...timestamps,
  },
  (table) => [
    unique("feedback_answer_question_key").on(table.feedbackId, table.kind, table.question),
    foreignKey({
      name: "feedback_answer_feedback_fk",
      columns: [table.workspaceId, table.feedbackId],
      foreignColumns: [feedback.workspaceId, feedback.id],
    }).onDelete("cascade"),
    check("feedback_answer_question_check", sql`char_length(${table.question}) between 1 and 80`),
    check("feedback_answer_answer_check", sql`char_length(${table.answer}) between 1 and 300`),
    check(
      "feedback_answer_yes_maybe_no_check",
      sql`${table.kind} <> 'yes_maybe_no' or ${table.answer} in ('yes', 'maybe', 'no')`,
    ),
  ],
);

/**
 * One contact's catalog page. The row can exist before any token, to keep a
 * "turned off" or an end date. Only the SHA-256 of the token is looked up; the
 * token itself is kept encrypted so every email can carry the same address.
 */
// The catalog's per-contact link lives here, next to the marks that can point
// at it; the rest of the catalog is in ./catalog.ts.
export const catalogLink = pgTable(
  "catalog_link",
  {
    id: uuid().primaryKey().defaultRandom(),
    workspaceId: workspaceIdColumn(),
    contactId: uuid().notNull(),
    tokenHash: text(),
    tokenEncrypted: text(),
    tokenIssuedAt: timestamp({ withTimezone: true }),
    turnedOffAt: timestamp({ withTimezone: true }),
    endsAt: timestamp({ withTimezone: true }),
    /** When the latest counted visit started; "New" badges compare with it. */
    lastVisitAt: timestamp({ withTimezone: true }),
    firstViewedAt: timestamp({ withTimezone: true }),
    lastActivityAt: timestamp({ withTimezone: true }),
    sessions: integer().notNull().default(0),
    /** Visits that played at least one track. */
    plays: integer().notNull().default(0),
    downloads: integer().notNull().default(0),
    ...timestamps,
  },
  (table) => [
    unique("catalog_link_workspace_id_id_key").on(table.workspaceId, table.id),
    unique("catalog_link_contact_id_key").on(table.contactId),
    unique("catalog_link_token_hash_key").on(table.tokenHash),
    foreignKey({
      name: "catalog_link_contact_fk",
      columns: [table.workspaceId, table.contactId],
      foreignColumns: [contact.workspaceId, contact.id],
    }).onDelete("cascade"),
    check(
      "catalog_link_token_check",
      sql`(${table.tokenHash} is null) = (${table.tokenEncrypted} is null)`,
    ),
    check(
      "catalog_link_counters_check",
      sql`${table.sessions} >= 0 and ${table.plays} >= 0 and ${table.downloads} >= 0`,
    ),
  ],
);

/**
 * Catalog links that were sent once and open nothing any more: replaced with
 * "Make a new link", or of a contact merged into this one. Someone may still
 * have one in an old message, so the opt-out on the closed page keeps working
 * for the person the link was made for. Only the opt-out reads this table.
 */
export const catalogFormerToken = pgTable(
  "catalog_former_token",
  {
    /** SHA-256 of the token; it cannot be turned back into the link. */
    tokenHash: text().primaryKey(),
    workspaceId: workspaceIdColumn(),
    contactId: uuid().notNull(),
  },
  (table) => [
    foreignKey({
      name: "catalog_former_token_contact_fk",
      columns: [table.workspaceId, table.contactId],
      foreignColumns: [contact.workspaceId, contact.id],
    }).onDelete("cascade"),
    index("catalog_former_token_workspace_id_contact_id_idx").on(
      table.workspaceId,
      table.contactId,
    ),
  ],
);

/**
 * The inaudible mark in one person's downloads of one track. It is random, so
 * a leaked file tells a stranger nothing; only this row says whose copy it
 * was, and it goes with the link. A listener of the pool who leaves takes
 * only their name off it.
 */
export const downloadMark = pgTable(
  "download_mark",
  {
    id: uuid().primaryKey().defaultRandom(),
    workspaceId: workspaceIdColumn(),
    /**
     * Whose copy: a listening link's recipient, a contact's catalog, or a
     * listener of the track pool. Exactly one is set.
     */
    listenLinkId: uuid(),
    catalogLinkId: uuid(),
    /** Null again once that listener has left: then only `from_pool` is known. */
    listenerUserId: uuid().references(() => listenerProfile.userId, { onDelete: "set null" }),
    fromPool: boolean().notNull().default(false),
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
    unique("download_mark_catalog_link_id_track_id_key").on(table.catalogLinkId, table.trackId),
    foreignKey({
      name: "download_mark_catalog_link_fk",
      columns: [table.workspaceId, table.catalogLinkId],
      foreignColumns: [catalogLink.workspaceId, catalogLink.id],
    }).onDelete("cascade"),
    unique("download_mark_listener_user_id_track_id_key").on(table.listenerUserId, table.trackId),
    check(
      "download_mark_owner_check",
      sql`case when ${table.fromPool}
        then num_nonnulls(${table.listenLinkId}, ${table.catalogLinkId}) = 0
        else ${table.listenerUserId} is null
          and num_nonnulls(${table.listenLinkId}, ${table.catalogLinkId}) = 1 end`,
    ),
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
