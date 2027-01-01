import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  foreignKey,
  index,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { PRIVATE_POOL_ADDERS } from "../../domain/private-pool";
import { user } from "./auth";
import { workspaceIdColumn } from "./columns";
import { track } from "./library";
import { listenerProfile } from "./pool";

/*
 * Private pools (ADR-0012). Nothing of the track pool reads these tables, and
 * who may hear a track is asked in repositories/private-pool-access.ts alone.
 */

export const privatePoolAdders = pgEnum("private_pool_adders", PRIVATE_POOL_ADDERS);

/** It belongs to the workspace whose plan it came with. Closing it deletes the row. */
export const privatePool = pgTable(
  "private_pool",
  {
    id: uuid().primaryKey().defaultRandom(),
    workspaceId: workspaceIdColumn(),
    /** Whoever made it. They are in it as well, and it closes when their listener side goes. */
    makerId: uuid()
      .notNull()
      .references(() => listenerProfile.userId, { onDelete: "cascade" }),
    name: text().notNull(),
    adders: privatePoolAdders().notNull().default("everybody"),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique("private_pool_workspace_id_id_key").on(table.workspaceId, table.id),
    index("private_pool_maker_id_idx").on(table.makerId),
    check("private_pool_name_check", sql`char_length(${table.name}) between 1 and 40`),
  ],
);

/**
 * One row while somebody is in a pool. Taking them out deletes it, and with it
 * the tracks they added and the links they made.
 */
export const privatePoolMember = pgTable(
  "private_pool_member",
  {
    poolId: uuid().notNull(),
    workspaceId: workspaceIdColumn(),
    userId: uuid()
      .notNull()
      .references(() => listenerProfile.userId, { onDelete: "cascade" }),
    isManager: boolean().notNull().default(false),
    /** Who let them in, and for whom that link was: the managers alone read it. */
    invitedBy: uuid().references(() => listenerProfile.userId, { onDelete: "set null" }),
    invitedAs: text(),
    joinedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.poolId, table.userId] }),
    foreignKey({
      name: "private_pool_member_pool_fk",
      columns: [table.workspaceId, table.poolId],
      foreignColumns: [privatePool.workspaceId, privatePool.id],
    }).onDelete("cascade"),
    unique("private_pool_member_workspace_id_pool_id_user_id_key").on(
      table.workspaceId,
      table.poolId,
      table.userId,
    ),
    index("private_pool_member_user_id_idx").on(table.userId),
    index("private_pool_member_invited_by_idx").on(table.invitedBy),
  ],
);

/** An open invitation: one link that lets one person in. Joining deletes it, and so does taking it back. */
export const privatePoolInvite = pgTable(
  "private_pool_invite",
  {
    id: uuid().primaryKey().defaultRandom(),
    poolId: uuid().notNull(),
    workspaceId: workspaceIdColumn(),
    /** Of the random part of its address, which is shown once (crypto/tokens.ts). */
    tokenHash: text().notNull(),
    /** It ends with their place in the pool, and counts only while they may invite. */
    invitedBy: uuid().notNull(),
    /** For whom it is, in the words of whoever made it. */
    forWhom: text(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    /** Not now(), the start of a transaction that may have waited: see `taken_out_at`. */
    createdAt: timestamp({ withTimezone: true })
      .notNull()
      .default(sql`clock_timestamp()`),
  },
  (table) => [
    foreignKey({
      name: "private_pool_invite_member_fk",
      columns: [table.workspaceId, table.poolId, table.invitedBy],
      foreignColumns: [
        privatePoolMember.workspaceId,
        privatePoolMember.poolId,
        privatePoolMember.userId,
      ],
    }).onDelete("cascade"),
    unique("private_pool_invite_token_hash_key").on(table.tokenHash),
    index("private_pool_invite_pool_id_idx").on(table.poolId),
    check(
      "private_pool_invite_for_whom_check",
      sql`char_length(${table.forWhom}) between 1 and 40`,
    ),
  ],
);

/**
 * Somebody was taken out of a pool. Only joining reads it: a link from before
 * does not let them in again. It hangs on the account, so that leaving the
 * listener side and coming back does not end it.
 */
export const privatePoolTakenOut = pgTable(
  "private_pool_taken_out",
  {
    poolId: uuid().notNull(),
    workspaceId: workspaceIdColumn(),
    userId: uuid()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** A link counts when it was made after this, and both are written with the pool locked. */
    takenOutAt: timestamp({ withTimezone: true })
      .notNull()
      .default(sql`clock_timestamp()`),
  },
  (table) => [
    primaryKey({ columns: [table.poolId, table.userId] }),
    foreignKey({
      name: "private_pool_taken_out_pool_fk",
      columns: [table.workspaceId, table.poolId],
      foreignColumns: [privatePool.workspaceId, privatePool.id],
    }).onDelete("cascade"),
    index("private_pool_taken_out_user_id_idx").on(table.userId),
  ],
);

/**
 * A track in a pool, for as long as the row is there. `workspace_id` is the
 * artist's, and the pool may be another workspace's: the reference to the
 * member who added it is the one that does not carry a workspace.
 */
export const privatePoolTrack = pgTable(
  "private_pool_track",
  {
    id: uuid().primaryKey().defaultRandom(),
    workspaceId: workspaceIdColumn(),
    trackId: uuid().notNull(),
    poolId: uuid().notNull(),
    addedBy: uuid().notNull(),
    /** Which text about rights and AI they agreed to (domain/pool.ts). */
    statementVersion: smallint().notNull(),
    addedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: "private_pool_track_track_fk",
      columns: [table.workspaceId, table.trackId],
      foreignColumns: [track.workspaceId, track.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "private_pool_track_member_fk",
      columns: [table.poolId, table.addedBy],
      foreignColumns: [privatePoolMember.poolId, privatePoolMember.userId],
    }).onDelete("cascade"),
    unique("private_pool_track_workspace_id_id_key").on(table.workspaceId, table.id),
    unique("private_pool_track_pool_id_track_id_key").on(table.poolId, table.trackId),
    index("private_pool_track_workspace_id_track_id_idx").on(table.workspaceId, table.trackId),
    index("private_pool_track_pool_id_added_by_idx").on(table.poolId, table.addedBy),
  ],
);
