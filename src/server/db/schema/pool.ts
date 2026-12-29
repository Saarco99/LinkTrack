import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  date,
  foreignKey,
  index,
  pgEnum,
  pgTable,
  primaryKey,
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
    startsAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    endsAt: timestamp({ withTimezone: true }).notNull(),
    /** Taken out, or tidied up after its end so that the track may come back. */
    closedAt: timestamp({ withTimezone: true }),
    /** Who said "I made this or have the right to share it", at `starts_at`. */
    rightsConfirmedBy: uuid().references(() => user.id, { onDelete: "set null" }),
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
    check("pool_entry_genres_check", sql`cardinality(${table.genres}) between 1 and 3`),
    check("pool_entry_time_check", sql`${table.endsAt} > ${table.startsAt}`),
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
  ],
);
