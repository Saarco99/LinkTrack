import { sql } from "drizzle-orm";
import {
  check,
  date,
  foreignKey,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { timestamps, workspaceIdColumn } from "./columns";
import { workspaceMember } from "./workspace";

/**
 * How one member likes their screens, per workspace: in label mode each
 * member keeps their own view. Leaving the workspace removes the row.
 */
export const memberPreference = pgTable(
  "member_preference",
  {
    workspaceId: workspaceIdColumn(),
    userId: uuid().notNull(),
    /** Sent-page squares in display order; null shows the defaults. Keys are checked in the app. */
    sentTiles: text().array(),
    /** Home's four squares in order; null shows the defaults. Keys are checked in the app. */
    homeSquares: text().array(),
    /** Which dates Home's activity squares cover (domain/home-squares.ts); null is all time. */
    homePeriod: text(),
    /** The last "Start from today", a button Home had until 2027; whoever used it keeps the start. */
    homeSince: timestamp({ withTimezone: true }),
    /** The member's own dates, whole days in the workspace's time zone; no end is until now. */
    homeFrom: date(),
    homeTo: date(),
    ...timestamps,
  },
  (table) => [
    primaryKey({ columns: [table.workspaceId, table.userId] }),
    foreignKey({
      name: "member_preference_member_fk",
      columns: [table.workspaceId, table.userId],
      foreignColumns: [workspaceMember.workspaceId, workspaceMember.userId],
    }).onDelete("cascade"),
    check(
      "member_preference_sent_tiles_check",
      sql`coalesce(cardinality(${table.sentTiles}), 0) <= 32`,
    ),
    check(
      "member_preference_home_squares_check",
      sql`coalesce(cardinality(${table.homeSquares}), 0) <= 32`,
    ),
    check("member_preference_home_dates_check", sql`${table.homeFrom} <= ${table.homeTo}`),
  ],
);
