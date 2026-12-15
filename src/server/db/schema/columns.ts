import { timestamp, uuid } from "drizzle-orm/pg-core";
import { workspace } from "./workspace";

export const timestamps = {
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp({ withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
};

/** Every domain table carries its workspace, children included (ADR-0003 §1). */
export const workspaceIdColumn = () =>
  uuid()
    .notNull()
    .references(() => workspace.id, { onDelete: "cascade" });
