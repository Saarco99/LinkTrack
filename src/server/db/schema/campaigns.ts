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
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { BOUNCE_REASONS } from "../../domain/bounces";
import type { ChannelTexts } from "../../domain/campaigns";
import { MESSAGE_STATES, TRANSITION_ACTORS } from "../../domain/message-state";
import { user } from "./auth";
import { channelAccount } from "./channels";
import { timestamps, workspaceIdColumn } from "./columns";
import { contact, deliveryChannel } from "./contacts";
import { pageVersion, release, track } from "./library";

export const campaignStatus = pgEnum("campaign_status", [
  "draft",
  "active",
  "completed",
  "cancelled",
]);

export const campaign = pgTable(
  "campaign",
  {
    id: uuid().primaryKey().defaultRandom(),
    workspaceId: workspaceIdColumn(),
    /** What the campaign sends: one track or one release, never both. */
    trackId: uuid(),
    releaseId: uuid(),
    name: text().notNull(),
    /** Null for campaigns that only use assisted channels. */
    channelAccountId: uuid(),
    subjectTemplate: text(),
    bodyTemplate: text().notNull().default(""),
    /** The platforms with a text of their own, in place of `body_template`. */
    channelTexts: jsonb().$type<ChannelTexts>().notNull().default({}),
    linkExpiryDays: integer().notNull(),
    allowDownload: boolean().notNull().default(false),
    /** Downloads unlock only once the recipient rated the track and commented. */
    feedbackBeforeDownload: boolean().notNull().default(false),
    /** Default play limit for new recipients' links; null means no limit. */
    playLimit: integer(),
    /** Not used since 2026-12-29: time zones left the app ("Send later" replaced them). */
    deliverInMorning: boolean().notNull().default(false),
    status: campaignStatus().notNull().default("draft"),
    /** Null when LinkTrack drafted it by itself, for a new track, from a preset. */
    createdBy: uuid().references(() => user.id, { onDelete: "set null" }),
    archivedAt: timestamp({ withTimezone: true }),
    /**
     * A finished demo campaign from "See it with sample data". It can be
     * looked at, never changed or sent, and goes with the sample data.
     */
    isSample: boolean().notNull().default(false),
    /**
     * The thank-you draft that release day prepares for the track's
     * supporters. One per track; it is reviewed and approved like any other.
     */
    releaseThanks: boolean().notNull().default(false),
    ...timestamps,
  },
  (table) => [
    unique("campaign_workspace_id_id_key").on(table.workspaceId, table.id),
    // A track or account used by a campaign is archived or paused, not deleted.
    foreignKey({
      name: "campaign_track_fk",
      columns: [table.workspaceId, table.trackId],
      foreignColumns: [track.workspaceId, track.id],
    }),
    foreignKey({
      name: "campaign_release_fk",
      columns: [table.workspaceId, table.releaseId],
      foreignColumns: [release.workspaceId, release.id],
    }),
    foreignKey({
      name: "campaign_channel_account_fk",
      columns: [table.workspaceId, table.channelAccountId],
      foreignColumns: [channelAccount.workspaceId, channelAccount.id],
    }),
    index("campaign_workspace_id_archived_at_idx").on(table.workspaceId, table.archivedAt),
    check("campaign_link_expiry_days_check", sql`${table.linkExpiryDays} between 1 and 365`),
    index("campaign_workspace_id_release_id_idx").on(table.workspaceId, table.releaseId),
    check("campaign_subject_check", sql`num_nonnulls(${table.trackId}, ${table.releaseId}) = 1`),
    check("campaign_play_limit_check", sql`${table.playLimit} between 1 and 100`),
  ],
);

/**
 * A saved recipe for campaigns: who gets it, from which account, and the
 * message. With `autoDraftOnNewTrack`, every new track gets a campaign drafted
 * from it; the artist still approves each message (CLAUDE.md §2.1).
 */
export const campaignPreset = pgTable(
  "campaign_preset",
  {
    id: uuid().primaryKey().defaultRandom(),
    workspaceId: workspaceIdColumn(),
    name: text().notNull(),
    /** A contact list (stored as a contact tag). Null: recipients are picked by hand. */
    listName: text(),
    channelAccountId: uuid(),
    subjectTemplate: text().notNull(),
    bodyTemplate: text().notNull(),
    linkExpiryDays: integer().notNull().default(30),
    allowDownload: boolean().notNull().default(false),
    autoDraftOnNewTrack: boolean().notNull().default(false),
    ...timestamps,
  },
  (table) => [
    unique("campaign_preset_workspace_id_id_key").on(table.workspaceId, table.id),
    foreignKey({
      name: "campaign_preset_channel_account_fk",
      columns: [table.workspaceId, table.channelAccountId],
      foreignColumns: [channelAccount.workspaceId, channelAccount.id],
    }),
    index("campaign_preset_workspace_id_idx").on(table.workspaceId),
    check("campaign_preset_link_expiry_days_check", sql`${table.linkExpiryDays} between 1 and 365`),
  ],
);

/**
 * A subject and message saved under a name, to start a campaign's message
 * from. Merge fields are stored as written. Using one copies its text into
 * the campaign; later edits to either side do not touch the other.
 */
export const messageTemplate = pgTable(
  "message_template",
  {
    id: uuid().primaryKey().defaultRandom(),
    workspaceId: workspaceIdColumn(),
    name: text().notNull(),
    subject: text().notNull(),
    body: text().notNull(),
    /** A new campaign's message opens with this one. Deleting it clears the choice. */
    isDefault: boolean().notNull().default(false),
    ...timestamps,
  },
  (table) => [
    unique("message_template_workspace_id_id_key").on(table.workspaceId, table.id),
    index("message_template_workspace_id_idx").on(table.workspaceId),
    // One default per workspace, held by the database itself.
    uniqueIndex("message_template_one_default_idx")
      .on(table.workspaceId)
      .where(sql`${table.isDefault}`),
  ],
);

export const campaignRecipient = pgTable(
  "campaign_recipient",
  {
    id: uuid().primaryKey().defaultRandom(),
    workspaceId: workspaceIdColumn(),
    campaignId: uuid().notNull(),
    /** Set to null by contact erasure, in the same transaction (ADR-0003 §7). */
    contactId: uuid(),
    /**
     * Whose entry this still is after a merge unlinked it, because the kept
     * contact was in the same campaign. Nothing is ever sent through it; it is
     * how an opt-out from this entry's messages, or an erasure, finds the person.
     */
    mergedContactId: uuid(),
    channel: deliveryChannel().notNull(),
    /** Keeps the dashboard readable after erasure; cleared with it. */
    displayNameSnapshot: text(),
    /** Optional workspace-local override; null uses sent time plus seven days. */
    followUpAt: timestamp({ withTimezone: true }),
    /**
     * The page version picked for this person here; it wins over their role.
     * `normal_page` picks the page without a version. Neither: by role.
     */
    pageVersionId: uuid(),
    normalPage: boolean().notNull().default(false),
    ...timestamps,
  },
  (table) => [
    unique("campaign_recipient_workspace_id_id_key").on(table.workspaceId, table.id),
    // A contact can get the campaign once per channel (email, SoundCloud,
    // Trackstack); each channel has its own listening link and stats.
    unique("campaign_recipient_campaign_id_contact_id_channel_key").on(
      table.campaignId,
      table.contactId,
      table.channel,
    ),
    foreignKey({
      name: "campaign_recipient_campaign_fk",
      columns: [table.workspaceId, table.campaignId],
      foreignColumns: [campaign.workspaceId, campaign.id],
    }).onDelete("cascade"),
    // No cascade: erasing a contact must clear the recipient explicitly so
    // campaign totals never change silently.
    foreignKey({
      name: "campaign_recipient_contact_fk",
      columns: [table.workspaceId, table.contactId],
      foreignColumns: [contact.workspaceId, contact.id],
    }),
    foreignKey({
      name: "campaign_recipient_merged_contact_fk",
      columns: [table.workspaceId, table.mergedContactId],
      foreignColumns: [contact.workspaceId, contact.id],
    }),
    // No cascade: deleting a version clears the choice first, in the same transaction.
    foreignKey({
      name: "campaign_recipient_page_version_fk",
      columns: [table.workspaceId, table.pageVersionId],
      foreignColumns: [pageVersion.workspaceId, pageVersion.id],
    }),
    index("campaign_recipient_page_version_idx")
      .on(table.workspaceId, table.pageVersionId)
      .where(sql`${table.pageVersionId} is not null`),
    check(
      "campaign_recipient_page_check",
      sql`not (${table.normalPage} and ${table.pageVersionId} is not null)`,
    ),
    index("campaign_recipient_workspace_id_campaign_id_idx").on(
      table.workspaceId,
      table.campaignId,
    ),
    index("campaign_recipient_workspace_id_follow_up_at_idx").on(
      table.workspaceId,
      table.followUpAt,
    ),
    index("campaign_recipient_contact_id_idx").on(table.contactId),
    index("campaign_recipient_merged_contact_id_idx")
      .on(table.mergedContactId)
      .where(sql`${table.mergedContactId} is not null`),
  ],
);

export const messageKind = pgEnum("message_kind", ["initial", "follow_up"]);
export type MessageKind = (typeof messageKind.enumValues)[number];

/** The values and the transitions between them live in the domain (ADR-0003 §4). */
export const messageState = pgEnum("message_state", MESSAGE_STATES);
export type MessageState = (typeof messageState.enumValues)[number];

/** Why an email bounced, in plain categories (see `src/server/domain/bounces.ts`). */
export const bounceReason = pgEnum("bounce_reason", BOUNCE_REASONS);

export const message = pgTable(
  "message",
  {
    id: uuid().primaryKey().defaultRandom(),
    workspaceId: workspaceIdColumn(),
    campaignRecipientId: uuid().notNull(),
    kind: messageKind().notNull().default("initial"),
    channelAccountId: uuid(),
    // Nullable because contact erasure clears them. The body holds the
    // {{listen_link}} placeholder; the token exists only in the delivered copy.
    toAddress: text(),
    /**
     * Assisted channels: the address "Open profile" offered when the artist
     * copied the message or marked it as sent. It is the contact's current
     * one, so `to_address` can name an older profile, even a stranger's.
     * Email: an address from before the contact was corrected, when a try
     * whose outcome nobody knows may have reached it.
     */
    openedAddresses: text().array(),
    subject: text(),
    body: text(),
    /**
     * False: the text comes from the campaign's shared message and follows it.
     * True: the artist wrote it for this person. Null: from before 2026-12-30,
     * so the words have to tell.
     */
    ownText: boolean(),
    state: messageState().notNull().default("draft"),
    approvedAt: timestamp({ withTimezone: true }),
    approvedBy: uuid().references(() => user.id, { onDelete: "set null" }),
    queuedAt: timestamp({ withTimezone: true }),
    /**
     * A queued email is not sent before this moment: the end of its delay, or
     * a morning for one approved until 2026-12-29. Null sends as soon as pace
     * and daily cap allow.
     */
    sendAfter: timestamp({ withTimezone: true }),
    /** "Send later": how long after its approval this email may go. Null: no delay of its own. */
    sendDelayMinutes: integer(),
    sentAt: timestamp({ withTimezone: true }),
    failedAt: timestamp({ withTimezone: true }),
    attempts: integer().notNull().default(0),
    errorCode: text(),
    /** Redacted before it is stored. */
    errorMessage: text(),
    smtpMessageId: text(),
    /**
     * A hard bounce, tracked apart from the send state like replies and
     * opt-outs (ADR-0003 §4): a refusal at send time (the message is
     * `failed`) or a bounce report that came back later (it stays `sent`).
     * Only the category and status code are kept, never the report.
     */
    bouncedAt: timestamp({ withTimezone: true }),
    bounceReason: bounceReason(),
    /** The RFC 3463 enhanced status code, such as "5.1.1". */
    bounceStatus: text(),
    ...timestamps,
  },
  (table) => [
    unique("message_workspace_id_id_key").on(table.workspaceId, table.id),
    unique("message_campaign_recipient_id_kind_key").on(table.campaignRecipientId, table.kind),
    foreignKey({
      name: "message_campaign_recipient_fk",
      columns: [table.workspaceId, table.campaignRecipientId],
      foreignColumns: [campaignRecipient.workspaceId, campaignRecipient.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "message_channel_account_fk",
      columns: [table.workspaceId, table.channelAccountId],
      foreignColumns: [channelAccount.workspaceId, channelAccount.id],
    }),
    index("message_workspace_id_state_idx").on(table.workspaceId, table.state),
    // The order of the Sent page (repositories/sent.ts, latestAt).
    index("message_workspace_id_latest_idx").on(
      table.workspaceId,
      sql`coalesce(${table.sentAt}, ${table.updatedAt}, ${table.createdAt}) desc`,
      table.id.desc().nullsFirst(),
    ),
    // Rolling 24-hour daily cap per account.
    index("message_channel_account_id_sent_at_idx").on(table.channelAccountId, table.sentAt),
    // "Sent to you" finds what was sent to one account's address (ADR-0011).
    index("message_sent_to_address_idx")
      .on(sql`lower(${table.toAddress})`)
      .where(sql`${table.state} = 'sent'`),
    // Reply detection matches In-Reply-To and References against this.
    index("message_smtp_message_id_idx").on(table.smtpMessageId),
    // The Sent page lists a workspace's bounces (the "Bounced" filter).
    index("message_workspace_id_bounced_at_idx")
      .on(table.workspaceId, table.bouncedAt)
      .where(sql`${table.bouncedAt} is not null`),
    check("message_attempts_check", sql`${table.attempts} >= 0`),
    check("message_send_delay_check", sql`${table.sendDelayMinutes} between 1 and 10080`),
    check(
      "message_bounce_check",
      sql`(${table.bouncedAt} is null) = (${table.bounceReason} is null) and (${table.bounceStatus} is null or (${table.bouncedAt} is not null and ${table.bounceStatus} ~ '^[245]\\.[0-9]{1,3}\\.[0-9]{1,3}$'))`,
    ),
  ],
);

export const transitionActor = pgEnum("transition_actor", TRANSITION_ACTORS);

/** Written in the same transaction as every state change. Feeds the timeline. */
export const messageTransition = pgTable(
  "message_transition",
  {
    id: uuid().primaryKey().defaultRandom(),
    workspaceId: workspaceIdColumn(),
    messageId: uuid().notNull(),
    /** Null for the transition that creates the message. */
    fromState: messageState(),
    toState: messageState().notNull(),
    actorKind: transitionActor().notNull(),
    actorUserId: uuid().references(() => user.id, { onDelete: "set null" }),
    reason: text(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: "message_transition_message_fk",
      columns: [table.workspaceId, table.messageId],
      foreignColumns: [message.workspaceId, message.id],
    }).onDelete("cascade"),
    index("message_transition_message_id_created_at_idx").on(table.messageId, table.createdAt),
  ],
);

export const replySource = pgEnum("reply_source", ["imap", "manual"]);

export const reply = pgTable(
  "reply",
  {
    id: uuid().primaryKey().defaultRandom(),
    workspaceId: workspaceIdColumn(),
    messageId: uuid().notNull(),
    source: replySource().notNull(),
    receivedAt: timestamp({ withTimezone: true }).notNull(),
    snippet: text(),
    /** Message-ID header of the reply; null for replies logged by hand. */
    replyMessageId: text(),
    imapUid: bigint({ mode: "number" }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    // A re-sync never adds the same reply twice.
    unique("reply_workspace_id_reply_message_id_key").on(table.workspaceId, table.replyMessageId),
    foreignKey({
      name: "reply_message_fk",
      columns: [table.workspaceId, table.messageId],
      foreignColumns: [message.workspaceId, message.id],
    }).onDelete("cascade"),
    index("reply_message_id_received_at_idx").on(table.messageId, table.receivedAt),
    check("reply_snippet_length_check", sql`char_length(${table.snippet}) <= 280`),
  ],
);
