import { pgEnum, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { user } from "./auth";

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
