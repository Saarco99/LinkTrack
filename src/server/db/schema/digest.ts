import {
  date,
  integer,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { user } from "./auth";
import { workspaceIdColumn } from "./columns";

/**
 * `sending`: claimed, the email may be on its way. `failed`: certainly not
 * delivered, so a retry may claim it again. `rejected` and `unknown` are
 * final: a permanent refusal, or a send that may have arrived.
 */
export const digestDeliveryStatus = pgEnum("digest_delivery_status", [
  "sending",
  "sent",
  "failed",
  "rejected",
  "unknown",
]);
export type DigestDeliveryStatus = (typeof digestDeliveryStatus.enumValues)[number];

/**
 * One row per owner, workspace and digest day, claimed before the email goes
 * out: a retried or duplicated job finds the row and sends nothing twice.
 */
export const digestDelivery = pgTable(
  "digest_delivery",
  {
    workspaceId: workspaceIdColumn(),
    userId: uuid()
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** The day the digest covers in the owner's zone (UTC until 2026-12-27). */
    digestDate: date({ mode: "string" }).notNull(),
    status: digestDeliveryStatus().notNull().default("sending"),
    attempts: integer().notNull().default(1),
    /** A `DeliveryFailureCode`, never the server's reply text. */
    failureCode: text(),
    claimedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    sentAt: timestamp({ withTimezone: true }),
  },
  (table) => [primaryKey({ columns: [table.workspaceId, table.userId, table.digestDate] })],
);
