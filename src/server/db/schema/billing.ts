import { sql } from "drizzle-orm";
import {
  boolean,
  check,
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
import type { BillingProducts } from "../../domain/billing";
import type { PlanCurrency } from "../../domain/plan-settings";
import { PLAN_IDS, SUBSCRIPTION_STATUSES } from "../../domain/plans";
import { user } from "./auth";
import { workspaceIdColumn } from "./columns";
import { workspace } from "./workspace";

export const planId = pgEnum("plan_id", PLAN_IDS);
export const subscriptionStatus = pgEnum("subscription_status", SUBSCRIPTION_STATUSES);

/**
 * The plan a workspace pays for, as the payment company last reported it. No
 * row means it never bought one. Ids only: never card details or addresses.
 */
export const workspaceSubscription = pgTable("workspace_subscription", {
  workspaceId: uuid()
    .primaryKey()
    .references(() => workspace.id, { onDelete: "cascade" }),
  plan: planId().notNull(),
  status: subscriptionStatus().notNull(),
  provider: text().notNull(),
  providerCustomerId: text().notNull(),
  providerSubscriptionId: text().notNull().unique("workspace_subscription_provider_id_key"),
  currentPeriodEnd: timestamp({ withTimezone: true }).notNull(),
  cancelAtPeriodEnd: boolean().notNull().default(false),
  /** When the payment company made this change, so an older event that arrives late is ignored. */
  providerUpdatedAt: timestamp({ withTimezone: true }).notNull(),
  updatedAt: timestamp({ withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

/** A plan the site admin gave a workspace. Past ones stay, with when they were taken back. */
export const workspacePlanGrant = pgTable(
  "workspace_plan_grant",
  {
    id: uuid().primaryKey().defaultRandom(),
    workspaceId: workspaceIdColumn(),
    plan: planId().notNull(),
    /** Null: no end date. */
    endsAt: timestamp({ withTimezone: true }),
    note: text().notNull(),
    grantedBy: uuid().references(() => user.id, { onDelete: "set null" }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    revokedAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    index("workspace_plan_grant_workspace_id_idx").on(table.workspaceId),
    uniqueIndex("workspace_plan_grant_current_key")
      .on(table.workspaceId)
      .where(sql`${table.revokedAt} is null`),
  ],
);

/**
 * Events from the payment company, so one delivered twice is handled once. A
 * platform table: an event may name a workspace that no longer exists, and a
 * payment stays on record after its workspace is deleted.
 */
export const billingEvent = pgTable(
  "billing_event",
  {
    id: uuid().primaryKey().defaultRandom(),
    provider: text().notNull(),
    providerEventId: text().notNull(),
    type: text().notNull(),
    workspaceId: uuid().references(() => workspace.id, { onDelete: "set null" }),
    /** In the currency's smallest unit, such as cents. */
    amountMinor: integer(),
    currency: text(),
    status: text(),
    receivedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    processedAt: timestamp({ withTimezone: true }),
  },
  (table) => [
    unique("billing_event_provider_event_key").on(table.provider, table.providerEventId),
    index("billing_event_workspace_id_idx").on(table.workspaceId),
  ],
);

/**
 * What the plans share, set under Admin, Plans. One row for the whole site, or
 * none while the defaults in the code apply. A platform table, like
 * billing_event.
 */
export const planCatalog = pgTable(
  "plan_catalog",
  {
    id: integer().primaryKey().default(1),
    /** Three letters, such as USD. Every amount in plan_setting is in it. */
    currency: text().$type<PlanCurrency>().notNull(),
    showPrices: boolean().notNull().default(false),
    /** Counts the saves, so two admins at once cannot overwrite each other unseen. */
    version: integer().notNull(),
    updatedBy: uuid().references(() => user.id, { onDelete: "set null" }),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [check("plan_catalog_one_row_check", sql`${table.id} = 1`)],
);

/**
 * One plan's texts, limit and prices. These amounts are what the payment
 * company is told to charge (billing_connection).
 */
export const planSetting = pgTable(
  "plan_setting",
  {
    plan: planId().primaryKey(),
    catalogId: integer()
      .notNull()
      .default(1)
      .references(() => planCatalog.id, { onDelete: "cascade" }),
    /** Null: the app's own name and text. */
    name: text(),
    description: text(),
    storageMb: integer().notNull(),
    /** In the currency's smallest unit, such as cents. Null: not decided. */
    monthlyPriceMinor: integer(),
    yearlyPriceMinor: integer(),
  },
  (table) => [
    // 0 would mean "no limit" where the limit is read.
    check("plan_setting_storage_check", sql`${table.storageMb} > 0`),
    check(
      "plan_setting_price_check",
      sql`${table.monthlyPriceMinor} > 0 and ${table.yearlyPriceMinor} > 0`,
    ),
    check(
      "plan_setting_basic_free_check",
      sql`${table.plan} <> 'basic' or (${table.monthlyPriceMinor} is null and ${table.yearlyPriceMinor} is null)`,
    ),
  ],
);

/**
 * What LinkTrack set up at the payment company, under Admin, Plans. One row,
 * or none before that. A platform table, like billing_event.
 */
export const billingConnection = pgTable(
  "billing_connection",
  {
    id: integer().primaryKey().default(1),
    /** Its products are unknown to another one, such as the real one after the test one. */
    provider: text().notNull(),
    products: jsonb().$type<BillingProducts>().notNull(),
    webhookId: text(),
    webhookUrl: text(),
    /** Checks that a message really comes from the payment company. AES-256-GCM. */
    webhookSecretEncrypted: text(),
    /** The plan_catalog version the company has. Null while sending it is unfinished. */
    catalogVersion: integer(),
    updatedBy: uuid().references(() => user.id, { onDelete: "set null" }),
    updatedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [check("billing_connection_one_row_check", sql`${table.id} = 1`)],
);
