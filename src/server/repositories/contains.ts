import { ilike, or, type SQL } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";

/** What someone typed as a pattern that finds it anywhere, with nothing in it special. */
export function containsPattern(query: string): string {
  return `%${query.replace(/[\\%_]/g, (character) => `\\${character}`)}%`;
}

/** Rows with every word of `query` in one of the columns; undefined for an empty search. */
export function matchesWords(
  query: string | undefined,
  columns: readonly (PgColumn | SQL)[],
): (SQL | undefined)[] {
  const words = query?.trim().split(/\s+/).filter(Boolean) ?? [];
  return words.map((word) => or(...columns.map((column) => ilike(column, containsPattern(word)))));
}
