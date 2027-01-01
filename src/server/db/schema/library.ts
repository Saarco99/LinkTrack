import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type { HexColor } from "../../domain/color";
import { LOGO_TONES } from "../../domain/listening-logo";
import { LOOK_BACKGROUNDS } from "../../domain/listening-look";
import { BACKDROP_KINDS, HEADING_FONTS } from "../../domain/listening-style";
import type { PageQuestion } from "../../domain/page-questions";
import type { PagePart, PageVersionRole, VersionWords } from "../../domain/page-versions";
import type { PageWords } from "../../domain/page-words";
import { timestamps, workspaceIdColumn } from "./columns";
import { contactRole } from "./contacts";
import { workspace } from "./workspace";

export interface ArtistLinks {
  soundcloud?: string;
  instagram?: string;
  spotify?: string;
  beatport?: string;
  bandcamp?: string;
  website?: string;
}

/** One per workspace; source of the {{artist}} and {{signature}} merge fields. */
export const artistProfile = pgTable("artist_profile", {
  workspaceId: uuid()
    .primaryKey()
    .references(() => workspace.id, { onDelete: "cascade" }),
  displayName: text().notNull(),
  bio: text(),
  links: jsonb().$type<ArtistLinks>().notNull().default({}),
  signature: text(),
  /** The artist lets listeners of the track pool open this profile from a track under this name. */
  showInPool: boolean().notNull().default(false),
  ...timestamps,
});

/**
 * The artist's profile picture, one per workspace like the profile itself. A
 * table of its own so a picture can be added before the profile is saved.
 * `publicId` is random and new for every upload: it names the picture in its
 * public URL, which therefore reveals neither the workspace nor the file.
 */
export const artistPicture = pgTable(
  "artist_picture",
  {
    workspaceId: uuid()
      .primaryKey()
      .references(() => workspace.id, { onDelete: "cascade" }),
    publicId: text().notNull(),
    storageKey: text().notNull(),
    contentType: text().notNull(),
    sizeBytes: integer().notNull(),
    ...timestamps,
  },
  (table) => [
    unique("artist_picture_public_id_key").on(table.publicId),
    unique("artist_picture_storage_key_key").on(table.storageKey),
    check(
      "artist_picture_content_type_check",
      sql`${table.contentType} in ('image/webp', 'image/jpeg')`,
    ),
    check("artist_picture_size_check", sql`${table.sizeBytes} > 0`),
  ],
);

export const lookBackground = pgEnum("look_background", LOOK_BACKGROUNDS);
export const logoTone = pgEnum("logo_tone", LOGO_TONES);
export const headingFont = pgEnum("heading_font", HEADING_FONTS);
export const lookBackdrop = pgEnum("look_backdrop", BACKDROP_KINDS);

/**
 * The artist's own look for their listening pages, one per workspace. It stays
 * here when the plan that shows it ends, and comes back with the plan. The
 * logo is all there or not at all; its `publicId` works like the picture's.
 */
export const listeningLook = pgTable(
  "listening_look",
  {
    workspaceId: uuid()
      .primaryKey()
      .references(() => workspace.id, { onDelete: "cascade" }),
    accent: text().$type<HexColor>().notNull(),
    background: lookBackground().notNull(),
    logoPublicId: text(),
    logoStorageKey: text(),
    logoContentType: text(),
    logoSizeBytes: integer(),
    logoWidth: integer(),
    logoHeight: integer(),
    logoTone: logoTone(),
    /** A paid extra like the rest of the look (`pageStyle`); "pixel" is LinkTrack's own. */
    headingFont: headingFont().notNull().default("pixel"),
    backdrop: lookBackdrop().notNull().default("plain"),
    /** The own background picture, kept like the logo; there only while `backdrop` is "picture". */
    backdropPublicId: text(),
    backdropStorageKey: text(),
    backdropContentType: text(),
    backdropSizeBytes: integer(),
    backdropWidth: integer(),
    backdropHeight: integer(),
    ...timestamps,
  },
  (table) => [
    unique("listening_look_logo_public_id_key").on(table.logoPublicId),
    unique("listening_look_logo_storage_key_key").on(table.logoStorageKey),
    // The accent ends up in a page's CSS, so nothing but a colour is ever stored.
    check("listening_look_accent_check", sql`${table.accent} ~ '^#[0-9a-f]{6}$'`),
    check(
      "listening_look_logo_complete_check",
      sql`num_nonnulls(${table.logoPublicId}, ${table.logoStorageKey}, ${table.logoContentType}, ${table.logoSizeBytes}, ${table.logoWidth}, ${table.logoHeight}, ${table.logoTone}) in (0, 7)`,
    ),
    check(
      "listening_look_logo_content_type_check",
      sql`${table.logoContentType} in ('image/webp', 'image/png')`,
    ),
    check(
      "listening_look_logo_size_check",
      sql`${table.logoSizeBytes} > 0 and ${table.logoWidth} > 0 and ${table.logoHeight} > 0`,
    ),
    unique("listening_look_backdrop_public_id_key").on(table.backdropPublicId),
    unique("listening_look_backdrop_storage_key_key").on(table.backdropStorageKey),
    check(
      "listening_look_backdrop_picture_check",
      sql`num_nonnulls(${table.backdropPublicId}, ${table.backdropStorageKey}, ${table.backdropContentType}, ${table.backdropSizeBytes}, ${table.backdropWidth}, ${table.backdropHeight}) = case when ${table.backdrop} = 'picture' then 6 else 0 end`,
    ),
    check(
      "listening_look_backdrop_content_type_check",
      sql`${table.backdropContentType} in ('image/webp', 'image/jpeg')`,
    ),
    check(
      "listening_look_backdrop_size_check",
      sql`${table.backdropSizeBytes} > 0 and ${table.backdropWidth} > 0 and ${table.backdropHeight} > 0`,
    ),
  ],
);

/**
 * The artist's own words for the texts their listening pages already have,
 * one row per workspace (domain/page-words.ts). Like the look, it stays when
 * the plan ends and comes back with the plan, and it is checked with Zod on
 * the way in and again on the way out.
 */
export const listeningWords = pgTable(
  "listening_words",
  {
    workspaceId: uuid()
      .primaryKey()
      .references(() => workspace.id, { onDelete: "cascade" }),
    words: jsonb().$type<PageWords>().notNull().default({}),
    ...timestamps,
  },
  (table) => [check("listening_words_words_check", sql`jsonb_typeof(${table.words}) = 'object'`)],
);

/**
 * A page version (domain/page-versions.ts): the listening page with other
 * words for contacts with these roles. `listening_words` stays the normal
 * page. A role belongs to one version of a workspace: every save checks that
 * under a lock on the workspace. Kept when the plan ends, like the words.
 */
export const pageVersion = pgTable(
  "page_version",
  {
    id: uuid().primaryKey().defaultRandom(),
    workspaceId: workspaceIdColumn(),
    name: text().notNull(),
    roles: contactRole()
      .array()
      .$type<PageVersionRole[]>()
      .notNull()
      .default(sql`'{}'::contact_role[]`),
    words: jsonb().$type<VersionWords>().notNull().default({}),
    /** Whether the page asks "Will you play it?". Versions from before #169 step 2 do. */
    asksWillPlay: boolean().notNull().default(true),
    /**
     * Up to three own questions, in order. They are only ever read and saved
     * with their version; an answer keeps its own copy of the question.
     */
    questions: jsonb().$type<PageQuestion[]>().notNull().default([]),
    /** Parts this page leaves out (domain/page-versions.ts, PAGE_PARTS). */
    hides: text()
      .array()
      .$type<PagePart[]>()
      .notNull()
      .default(sql`'{}'::text[]`),
    /** The order in the settings. It never decides who gets which page. */
    position: integer().notNull(),
    ...timestamps,
  },
  (table) => [
    unique("page_version_workspace_id_id_key").on(table.workspaceId, table.id),
    check("page_version_name_check", sql`char_length(${table.name}) between 1 and 40`),
    check("page_version_words_check", sql`jsonb_typeof(${table.words}) = 'object'`),
    check("page_version_questions_check", sql`jsonb_typeof(${table.questions}) = 'array'`),
    check("page_version_hides_check", sql`${table.hides} <@ array['highlight', 'about', 'links']`),
  ],
);

export const trackStatus = pgEnum("track_status", ["unreleased", "scheduled", "released"]);

export const track = pgTable(
  "track",
  {
    id: uuid().primaryKey().defaultRandom(),
    workspaceId: workspaceIdColumn(),
    title: text().notNull(),
    version: text(),
    artistDisplay: text(),
    bpm: integer(),
    musicalKey: text(),
    genre: text(),
    artworkUrl: text(),
    status: trackStatus().notNull().default("unreleased"),
    releaseDate: date({ mode: "string" }),
    /** Caps reported listening time on the listening page when known. */
    durationSeconds: integer(),
    /** The "best moment" to point label A&Rs at. */
    highlightSeconds: integer(),
    notes: text(),
    archivedAt: timestamp({ withTimezone: true }),
    /** Fictional demo data from "See it with sample data"; removed with it, never sent. */
    isSample: boolean().notNull().default(false),
    /**
     * Release day was set (date and public links, domain/release-day.ts).
     * While it is, the details form leaves status and release date alone.
     */
    releaseDaySetAt: timestamp({ withTimezone: true }),
    /**
     * When the track's listening pages turned into "Out now" pages. Only
     * release day sets it, so a status changed by hand switches nothing.
     */
    releasedAt: timestamp({ withTimezone: true }),
    ...timestamps,
  },
  (table) => [
    unique("track_workspace_id_id_key").on(table.workspaceId, table.id),
    check(
      "track_released_at_check",
      sql`${table.releasedAt} is null or ${table.releaseDaySetAt} is not null`,
    ),
    index("track_workspace_id_archived_at_idx").on(table.workspaceId, table.archivedAt),
    check("track_bpm_check", sql`${table.bpm} between 40 and 250`),
    check("track_duration_seconds_check", sql`${table.durationSeconds} > 0`),
    check("track_highlight_seconds_check", sql`${table.highlightSeconds} >= 0`),
  ],
);

/**
 * A public link of a released track (a store, a streaming service or a smart
 * link), shown as a plain button on its "Out now" pages. Public addresses,
 * so they are stored as they are; https only.
 */
export const trackReleaseLink = pgTable(
  "track_release_link",
  {
    id: uuid().primaryKey().defaultRandom(),
    workspaceId: workspaceIdColumn(),
    trackId: uuid().notNull(),
    /** The button's place, from 1. */
    position: smallint().notNull(),
    url: text().notNull(),
    /** The artist's own name for the button; null names it from the address. */
    label: text(),
    ...timestamps,
  },
  (table) => [
    foreignKey({
      name: "track_release_link_track_fk",
      columns: [table.workspaceId, table.trackId],
      foreignColumns: [track.workspaceId, track.id],
    }).onDelete("cascade"),
    unique("track_release_link_track_id_position_key").on(table.trackId, table.position),
    check("track_release_link_position_check", sql`${table.position} between 1 and 4`),
    check(
      "track_release_link_url_check",
      sql`${table.url} ~ '^https://' and char_length(${table.url}) <= 2000`,
    ),
    check("track_release_link_label_check", sql`char_length(${table.label}) between 1 and 40`),
  ],
);

export const trackAssetKind = pgEnum("track_asset_kind", [
  "soundcloud_secret",
  "soundcloud_public",
  "dropbox",
]);
export const trackAssetPurpose = pgEnum("track_asset_purpose", ["stream", "download"]);
export const assetCheckResult = pgEnum("asset_check_result", ["ok", "not_audio", "unreachable"]);

export const trackAsset = pgTable(
  "track_asset",
  {
    id: uuid().primaryKey().defaultRandom(),
    workspaceId: workspaceIdColumn(),
    trackId: uuid().notNull(),
    kind: trackAssetKind().notNull(),
    purpose: trackAssetPurpose().notNull(),
    /** Secret tokens and Dropbox rlkeys are as sensitive as the audio (ADR-0003 §2). */
    urlEncrypted: text().notNull(),
    /** Redacted form for lists, safe to render. */
    urlDisplay: text().notNull(),
    /** Resolved through oEmbed when saved, so listening pages never call oEmbed. */
    soundcloudTrackId: text(),
    isPrimary: boolean().notNull().default(false),
    lastCheckedAt: timestamp({ withTimezone: true }),
    lastCheckResult: assetCheckResult(),
    ...timestamps,
  },
  (table) => [
    foreignKey({
      name: "track_asset_track_fk",
      columns: [table.workspaceId, table.trackId],
      foreignColumns: [track.workspaceId, track.id],
    }).onDelete("cascade"),
    index("track_asset_track_id_idx").on(table.trackId),
    uniqueIndex("track_asset_primary_stream_key")
      .on(table.trackId)
      .where(sql`${table.isPrimary} and ${table.purpose} = 'stream'`),
  ],
);

/**
 * An uploaded WAV, MP3, FLAC or AIFF, one per track. Kept apart from track_asset, which
 * holds encrypted links: this is a file on the server's own storage. The
 * storage key is random, so the path reveals nothing about the track.
 */
export const trackAudio = pgTable(
  "track_audio",
  {
    id: uuid().primaryKey().defaultRandom(),
    workspaceId: workspaceIdColumn(),
    trackId: uuid().notNull(),
    storageKey: text().notNull(),
    originalName: text().notNull(),
    contentType: text().notNull(),
    sizeBytes: integer().notNull(),
    /** Null until the browser, or the worker where it cannot, has read the file. */
    durationMs: integer(),
    peaks: jsonb().$type<number[]>(),
    /**
     * The lighter MP3 that is streamed instead of the upload, made by the worker.
     * It is not counted against the storage limit, and never downloaded.
     */
    streamKey: text(),
    streamSizeBytes: integer(),
    /** When making the copy last failed; only the artist can play a WAV or FLAC then. */
    streamFailedAt: timestamp({ withTimezone: true }),
    /**
     * When the worker made the FLAC that a WAV or AIFF is kept as, next to
     * `storageKey` under the same name. `sizeBytes` stays that of the upload,
     * which is what counts against the storage limit.
     */
    packedAt: timestamp({ withTimezone: true }),
    packedSizeBytes: integer(),
    /** When the upload itself was deleted, a day or more after that. */
    originalRemovedAt: timestamp({ withTimezone: true }),
    /** Not every file can be kept as FLAC; this one stays as it was uploaded. */
    packFailedAt: timestamp({ withTimezone: true }),
    ...timestamps,
  },
  (table) => [
    foreignKey({
      name: "track_audio_track_fk",
      columns: [table.workspaceId, table.trackId],
      foreignColumns: [track.workspaceId, track.id],
    }).onDelete("cascade"),
    unique("track_audio_track_id_key").on(table.trackId),
    unique("track_audio_storage_key_key").on(table.storageKey),
    check(
      "track_audio_content_type_check",
      sql`${table.contentType} in ('audio/wav', 'audio/mpeg', 'audio/flac', 'audio/aiff')`,
    ),
    check("track_audio_size_check", sql`${table.sizeBytes} > 0`),
    unique("track_audio_stream_key_key").on(table.streamKey),
    check(
      "track_audio_stream_check",
      sql`(${table.streamKey} is null) = (${table.streamSizeBytes} is null) and (${table.streamSizeBytes} is null or ${table.streamSizeBytes} > 0)`,
    ),
    check(
      "track_audio_packed_check",
      sql`(${table.packedAt} is null) = (${table.packedSizeBytes} is null) and (${table.originalRemovedAt} is null or ${table.packedAt} is not null)`,
    ),
  ],
);

/**
 * An EP or album: the artist's own tracks under one title, in a chosen order.
 * The tracks stay in the library as they are and can be in several releases.
 */
export const release = pgTable(
  "release",
  {
    id: uuid().primaryKey().defaultRandom(),
    workspaceId: workspaceIdColumn(),
    title: text().notNull(),
    archivedAt: timestamp({ withTimezone: true }),
    ...timestamps,
  },
  (table) => [
    unique("release_workspace_id_id_key").on(table.workspaceId, table.id),
    index("release_workspace_id_archived_at_idx").on(table.workspaceId, table.archivedAt),
  ],
);

export const releaseTrack = pgTable(
  "release_track",
  {
    id: uuid().primaryKey().defaultRandom(),
    workspaceId: workspaceIdColumn(),
    releaseId: uuid().notNull(),
    trackId: uuid().notNull(),
    /** The place in the track list, from 1. */
    position: smallint().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique("release_track_release_id_track_id_key").on(table.releaseId, table.trackId),
    unique("release_track_release_id_position_key").on(table.releaseId, table.position),
    foreignKey({
      name: "release_track_release_fk",
      columns: [table.workspaceId, table.releaseId],
      foreignColumns: [release.workspaceId, release.id],
    }).onDelete("cascade"),
    // No cascade, like campaign_track_fk: a track in use is archived, not deleted.
    foreignKey({
      name: "release_track_track_fk",
      columns: [table.workspaceId, table.trackId],
      foreignColumns: [track.workspaceId, track.id],
    }),
    index("release_track_workspace_id_track_id_idx").on(table.workspaceId, table.trackId),
    check("release_track_position_check", sql`${table.position} between 1 and 20`),
  ],
);
