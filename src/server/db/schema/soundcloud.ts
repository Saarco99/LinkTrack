import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import {
  SOUNDCLOUD_CHECK_PROBLEMS,
  SOUNDCLOUD_CHECK_STATES,
  SOUNDCLOUD_SIGNAL_KINDS,
  SOUNDCLOUD_TRACK_STATES,
} from "@/server/domain/soundcloud-signals";
import { session } from "./auth";
import { timestamps, workspaceIdColumn } from "./columns";
import { contact } from "./contacts";
import { track } from "./library";
import { workspace } from "./workspace";

export const soundcloudConnectionStatus = pgEnum("soundcloud_connection_status", [
  "connected",
  "revoked",
]);

/**
 * The artist's own SoundCloud account, connected through its official API.
 * When SoundCloud withdraws the access, everything about the account is
 * deleted and only `revoked` stays, so the page can say what happened.
 */
export const soundcloudConnection = pgTable(
  "soundcloud_connection",
  {
    workspaceId: uuid()
      .primaryKey()
      .references(() => workspace.id, { onDelete: "cascade" }),
    status: soundcloudConnectionStatus().notNull().default("connected"),
    accountUrn: text(),
    username: text(),
    profileUrl: text(),
    /** Encrypted JSON with the access and refresh token. Never sent to the client. */
    tokensEncrypted: text(),
    accessExpiresAt: timestamp({ withTimezone: true }),
    /** For the "Check now" cool-down, which outlives the results. */
    checkRequestedAt: timestamp({ withTimezone: true }),
    ...timestamps,
  },
  (table) => [
    check(
      "soundcloud_connection_complete_check",
      sql`num_nulls(${table.accountUrn}, ${table.username}, ${table.profileUrl}, ${table.tokensEncrypted}, ${table.accessExpiresAt}) = case when ${table.status} = 'connected' then 0 else 5 end`,
    ),
  ],
);

export const soundcloudCheckState = pgEnum("soundcloud_check_state", SOUNDCLOUD_CHECK_STATES);
export const soundcloudCheckProblem = pgEnum("soundcloud_check_problem", SOUNDCLOUD_CHECK_PROBLEMS);

/**
 * The latest look at SoundCloud, one per workspace. SoundCloud's terms allow
 * keeping what its API returns only for the session, so the row hangs on the
 * sign-in session that asked: signing out deletes it, and with it every
 * result. `expiresAt` ends it for a session that stays open.
 */
export const soundcloudCheck = pgTable(
  "soundcloud_check",
  {
    id: uuid().primaryKey().defaultRandom(),
    workspaceId: workspaceIdColumn(),
    sessionId: uuid()
      .notNull()
      .references(() => session.id, { onDelete: "cascade" }),
    state: soundcloudCheckState().notNull().default("queued"),
    problem: soundcloudCheckProblem(),
    requestedAt: timestamp({ withTimezone: true }).notNull(),
    /** When a web or worker process took the check; a stale one is given up. */
    startedAt: timestamp({ withTimezone: true }),
    /** When the results below were read; null before the first ones. */
    checkedAt: timestamp({ withTimezone: true }),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    followers: integer(),
  },
  (table) => [
    unique("soundcloud_check_workspace_id_key").on(table.workspaceId),
    unique("soundcloud_check_workspace_id_id_key").on(table.workspaceId, table.id),
    foreignKey({
      name: "soundcloud_check_connection_fk",
      columns: [table.workspaceId],
      foreignColumns: [soundcloudConnection.workspaceId],
    }).onDelete("cascade"),
    index("soundcloud_check_session_id_idx").on(table.sessionId),
    index("soundcloud_check_state_requested_at_idx").on(table.state, table.requestedAt),
  ],
);

export const soundcloudTrackState = pgEnum("soundcloud_track_state", SOUNDCLOUD_TRACK_STATES);

/** A track's totals on SoundCloud. Numbers only: nobody is named here. */
export const soundcloudTrackResult = pgTable(
  "soundcloud_track_result",
  {
    id: uuid().primaryKey().defaultRandom(),
    workspaceId: workspaceIdColumn(),
    checkId: uuid().notNull(),
    trackId: uuid().notNull(),
    state: soundcloudTrackState().notNull(),
    likes: integer(),
    reposts: integer(),
    comments: integer(),
    /** The public track, or the profile for a private one; never a secret link. */
    sourceUrl: text(),
  },
  (table) => [
    unique("soundcloud_track_result_check_id_track_id_key").on(table.checkId, table.trackId),
    foreignKey({
      name: "soundcloud_track_result_check_fk",
      columns: [table.workspaceId, table.checkId],
      foreignColumns: [soundcloudCheck.workspaceId, soundcloudCheck.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "soundcloud_track_result_track_fk",
      columns: [table.workspaceId, table.trackId],
      foreignColumns: [track.workspaceId, track.id],
    }).onDelete("cascade"),
    index("soundcloud_track_result_track_id_idx").on(table.trackId),
  ],
);

export const soundcloudSignalKind = pgEnum("soundcloud_signal_kind", SOUNDCLOUD_SIGNAL_KINDS);

/** One fact about one of the artist's own contacts. Strangers never get a row. */
export const soundcloudSignal = pgTable(
  "soundcloud_signal",
  {
    id: uuid().primaryKey().defaultRandom(),
    workspaceId: workspaceIdColumn(),
    checkId: uuid().notNull(),
    contactId: uuid().notNull(),
    /** Null for `follows`, which is about the artist. */
    trackId: uuid(),
    kind: soundcloudSignalKind().notNull(),
  },
  (table) => [
    unique("soundcloud_signal_fact_key")
      .on(table.checkId, table.contactId, table.trackId, table.kind)
      .nullsNotDistinct(),
    foreignKey({
      name: "soundcloud_signal_check_fk",
      columns: [table.workspaceId, table.checkId],
      foreignColumns: [soundcloudCheck.workspaceId, soundcloudCheck.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "soundcloud_signal_contact_fk",
      columns: [table.workspaceId, table.contactId],
      foreignColumns: [contact.workspaceId, contact.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "soundcloud_signal_track_fk",
      columns: [table.workspaceId, table.trackId],
      foreignColumns: [track.workspaceId, track.id],
    }).onDelete("cascade"),
    index("soundcloud_signal_contact_id_idx").on(table.contactId),
    index("soundcloud_signal_track_id_idx").on(table.trackId),
    check(
      "soundcloud_signal_track_check",
      sql`(${table.kind} = 'follows') = (${table.trackId} is null)`,
    ),
  ],
);
