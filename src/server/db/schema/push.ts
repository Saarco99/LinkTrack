import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { session, user } from "./auth";

/**
 * A browser that shows LinkTrack's notifications (ADR-0009). The address and
 * the two keys come from the browser. Whoever has them can write to that
 * phone, so they are never in a log or an error.
 *
 * Deleting its session ends it, whoever does that and why. A sign-in that only
 * ran out does not: its row stays while a device hangs on it (`session.delete`
 * in auth/auth.ts). Code that tidies up such rows has to leave these alone.
 */
export const pushDevice = pgTable(
  "push_device",
  {
    id: uuid().primaryKey().defaultRandom(),
    userId: uuid()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    sessionId: uuid()
      .notNull()
      .references(() => session.id, { onDelete: "cascade" }),
    /** An address at Apple, Google, Mozilla or Microsoft (domain/push-service.ts). */
    endpoint: text().notNull().unique(),
    p256dh: text().notNull(),
    auth: text().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    lastSentAt: timestamp({ withTimezone: true }),
    /** Chosen on this device: other people may see its screen, and not that of another one. */
    showNames: boolean().notNull().default(false),
    /** When this person last had LinkTrack open in this browser, signed in. */
    seenAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("push_device_user_id_idx").on(table.userId),
    index("push_device_session_id_idx").on(table.sessionId),
  ],
);

/** What somebody wants to be told on their devices, all of them alike. */
export const pushPreference = pgTable("push_preference", {
  userId: uuid()
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  plays: boolean().notNull().default(true),
  answers: boolean().notNull().default(true),
  downloads: boolean().notNull().default(true),
  pool: boolean().notNull().default(true),
  privatePools: boolean().notNull().default(true),
  /**
   * When they last opened LinkTrack, in any browser with notifications on. The
   * number in a notification counts from here. This time and the next one are in
   * milliseconds, as JavaScript has them: the job compares them with what it
   * read before.
   */
  openedAt: timestamp({ withTimezone: true, precision: 3 }).notNull().defaultNow(),
  /** The last notifications had everything up to here. Null before the first ones. */
  toldUntil: timestamp({ withTimezone: true, precision: 3 }),
  /** The same for contacts with a bell, which do not wait for the quiet minutes. */
  bellUntil: timestamp({ withTimezone: true, precision: 3 }),
});

/**
 * The key pair that LinkTrack signs notifications with (VAPID, RFC 8292), made
 * on first use. One for the whole site: browsers tie each address to it.
 */
export const pushKey = pgTable(
  "push_key",
  {
    id: integer().primaryKey().default(1),
    /** The point on P-256, base64url. Browsers get it. */
    publicKey: text().notNull(),
    privateKeyEncrypted: text().notNull(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [check("push_key_one_row_check", sql`${table.id} = 1`)],
);
