import { sql } from "drizzle-orm";
import {
  boolean,
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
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
