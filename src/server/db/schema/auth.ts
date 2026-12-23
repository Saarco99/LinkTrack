import {
  bigint,
  boolean,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

// Tables owned by Better Auth (core + two-factor plugin). Field names must match
// what Better Auth expects; see node_modules/@better-auth/core/dist/db/get-tables.mjs
// and better-auth/dist/plugins/two-factor/schema.mjs. Ids are UUIDs because the
// auth config sets advanced.database.generateId = "uuid".

const timestamps = {
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp({ withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
};

export const user = pgTable("user", {
  id: uuid().primaryKey().defaultRandom(),
  name: text().notNull(),
  email: text().notNull().unique(),
  emailVerified: boolean().notNull().default(false),
  image: text(),
  twoFactorEnabled: boolean().default(false),
  // LinkTrack's own columns, not declared to Better Auth, so no auth endpoint
  // can read or change them. Set only from the server (admin:grant, /admin).
  /** "admin" for a platform admin; null for everyone else. */
  platformRole: text(),
  suspendedAt: timestamp({ withTimezone: true }),
  suspendReason: text(),
  /** Whether a platform admin gets an email when the server has a problem. */
  serverAlerts: boolean().notNull().default(true),
  /**
   * Settings → Appearance (domain/app-theme.ts), for this person on every
   * workspace and device. Values are checked in the app; a null accent keeps
   * the theme's own.
   */
  appTheme: text().notNull().default("studio"),
  appAccent: text(),
  pixelFont: boolean().notNull().default(true),
  ...timestamps,
});

export const session = pgTable(
  "session",
  {
    id: uuid().primaryKey().defaultRandom(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    token: text().notNull().unique(),
    ipAddress: text(),
    userAgent: text(),
    userId: uuid()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    ...timestamps,
  },
  (table) => [index("session_user_id_idx").on(table.userId)],
);

export const account = pgTable(
  "account",
  {
    id: uuid().primaryKey().defaultRandom(),
    accountId: text().notNull(),
    providerId: text().notNull(),
    userId: uuid()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    accessToken: text(),
    refreshToken: text(),
    idToken: text(),
    accessTokenExpiresAt: timestamp({ withTimezone: true }),
    refreshTokenExpiresAt: timestamp({ withTimezone: true }),
    scope: text(),
    password: text(),
    ...timestamps,
  },
  (table) => [index("account_user_id_idx").on(table.userId)],
);

export const verification = pgTable(
  "verification",
  {
    id: uuid().primaryKey().defaultRandom(),
    identifier: text().notNull(),
    value: text().notNull(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
    ...timestamps,
  },
  (table) => [index("verification_identifier_idx").on(table.identifier)],
);

export const twoFactor = pgTable(
  "two_factor",
  {
    id: uuid().primaryKey().defaultRandom(),
    // Better Auth encrypts the TOTP secret with AUTH_SECRET before storing it.
    secret: text().notNull(),
    backupCodes: text().notNull(),
    userId: uuid()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    verified: boolean().default(true),
    failedVerificationCount: integer().default(0),
    lockedUntil: timestamp({ withTimezone: true }),
  },
  (table) => [
    index("two_factor_secret_idx").on(table.secret),
    index("two_factor_user_id_idx").on(table.userId),
  ],
);

/**
 * Better Auth's rate-limit counters (rateLimit.storage = "database"). In
 * Postgres they survive a restart and hold across several web processes,
 * which per-process memory would not. Keys are "<client ip>|<path>".
 */
export const rateLimit = pgTable("rate_limit", {
  id: uuid().primaryKey().defaultRandom(),
  key: text().notNull().unique(),
  count: integer().notNull(),
  lastRequest: bigint({ mode: "number" }).notNull(),
});

/**
 * Account emails sent per recipient address in the current one-hour window,
 * so no one can flood an inbox through sign-up, confirmation or reset
 * requests from many client addresses. The address is stored only as a keyed
 * hash (a blind index); rows older than the window are deleted as new ones
 * come in.
 */
export const accountEmailLimit = pgTable(
  "account_email_limit",
  {
    recipientHash: text().primaryKey(),
    windowStart: timestamp({ withTimezone: true }).notNull().defaultNow(),
    count: integer().notNull().default(1),
  },
  (table) => [index("account_email_limit_window_start_idx").on(table.windowStart)],
);
