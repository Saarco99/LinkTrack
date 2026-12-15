import "server-only";
import { and, arrayContains, asc, count, eq, inArray, isNull, not, sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import { contact } from "@/server/db/schema";
import { contactLimits } from "@/server/domain/contacts/contact-input";
import { normalizeLabels, splitLabelList } from "@/server/domain/contacts/normalize";

/*
 * Contact lists are the contacts' tags under a friendlier name: one concept
 * instead of two, already filled by CSV imports and already searchable with a
 * GIN index. A list exists while at least one contact is on it.
 */

export interface ContactListSummary {
  name: string;
  members: number;
}

export type ListNameResult = { ok: true; name: string } | { ok: false; error: ListNameError };
export type ListNameError = "required" | "too_long" | "invalid";

/** A list name in its stored form: one label, trimmed and lowercased. */
export function normalizeListName(value: string): ListNameResult {
  const parts = splitLabelList(value);
  // Separators would split it into several lists when contacts are edited.
  if (parts.length > 1) return { ok: false, error: "invalid" };
  const result = normalizeLabels(parts, { maxItems: 1, maxLength: contactLimits.tags.maxLength });
  if (!result.ok) return { ok: false, error: "too_long" };
  const [name] = result.value;
  return name ? { ok: true, name } : { ok: false, error: "required" };
}

const active = (workspaceId: string) =>
  and(eq(contact.workspaceId, workspaceId), isNull(contact.archivedAt));

export async function listContactLists(workspaceId: string): Promise<ContactListSummary[]> {
  const name = sql<string>`unnest(${contact.tags})`.as("name");
  const tagged = db().select({ name }).from(contact).where(active(workspaceId)).as("tagged");
  const rows = await db()
    .select({ name: tagged.name, members: count() })
    .from(tagged)
    .groupBy(tagged.name)
    .orderBy(asc(tagged.name));
  return rows;
}

/**
 * Puts contacts on a list. Contacts already at the per-contact list limit
 * are left out and counted, so the artist can see that some were not added.
 */
export async function addToList(
  workspaceId: string,
  list: string,
  contactIds: readonly string[],
): Promise<{ added: number; full: number }> {
  const ids = [...new Set(contactIds)];
  if (ids.length === 0) return { added: 0, full: 0 };
  return db().transaction(async (tx) => {
    const target = and(
      active(workspaceId),
      inArray(contact.id, ids),
      not(arrayContains(contact.tags, [list])),
    );
    const updated = await tx
      .update(contact)
      .set({ tags: sql`array_append(${contact.tags}, ${list})`, updatedAt: new Date() })
      .where(and(target, sql`cardinality(${contact.tags}) < ${contactLimits.tags.maxItems}`))
      .returning({ id: contact.id });
    const [rest] = await tx.select({ full: count() }).from(contact).where(target);
    return { added: updated.length, full: rest?.full ?? 0 };
  });
}

export async function removeFromList(
  workspaceId: string,
  list: string,
  contactIds: readonly string[],
): Promise<number> {
  if (contactIds.length === 0) return 0;
  const updated = await db()
    .update(contact)
    .set({ tags: sql`array_remove(${contact.tags}, ${list})`, updatedAt: new Date() })
    .where(
      and(
        eq(contact.workspaceId, workspaceId),
        inArray(contact.id, [...contactIds]),
        arrayContains(contact.tags, [list]),
      ),
    )
    .returning({ id: contact.id });
  return updated.length;
}

/** Renames a list on every contact, merging it into the new name if that list exists. */
export async function renameList(workspaceId: string, from: string, to: string): Promise<number> {
  if (from === to) return 0;
  const updated = await db()
    .update(contact)
    .set({
      // Order-preserving de-duplication, for contacts already on both lists.
      tags: sql`array(
        select tag from unnest(array_replace(${contact.tags}, ${from}, ${to}))
          with ordinality as t(tag, position)
        group by tag order by min(position)
      )`,
      updatedAt: new Date(),
    })
    .where(and(eq(contact.workspaceId, workspaceId), arrayContains(contact.tags, [from])))
    .returning({ id: contact.id });
  return updated.length;
}

/** Deletes the list; the contacts on it stay. */
export async function deleteList(workspaceId: string, list: string): Promise<number> {
  const updated = await db()
    .update(contact)
    .set({ tags: sql`array_remove(${contact.tags}, ${list})`, updatedAt: new Date() })
    .where(and(eq(contact.workspaceId, workspaceId), arrayContains(contact.tags, [list])))
    .returning({ id: contact.id });
  return updated.length;
}
