import { sql } from "drizzle-orm";
import { check, pgEnum, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { LEGAL_PAGE_SLUGS } from "../../domain/legal-pages";
import { user } from "./auth";

export const legalPageSlug = pgEnum("legal_page_slug", LEGAL_PAGE_SLUGS);

/**
 * The site's own terms, privacy and refund pages, written in the admin area.
 * A platform table: the pages belong to the site, not to a workspace. The
 * draft and the published text are apart, so saving never changes what
 * visitors read; only publishing does, and that is in the admin log.
 */
export const legalPage = pgTable(
  "legal_page",
  {
    slug: legalPageSlug().primaryKey(),
    /** The draft the admin edits. */
    body: text().notNull(),
    /** What visitors read. Null until an admin publishes the page. */
    publishedBody: text(),
    publishedAt: timestamp({ withTimezone: true }),
    updatedBy: uuid().references(() => user.id, { onDelete: "set null" }),
    updatedAt: timestamp({ withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    check(
      "legal_page_published_check",
      sql`(${table.publishedBody} is null) = (${table.publishedAt} is null)`,
    ),
  ],
);
