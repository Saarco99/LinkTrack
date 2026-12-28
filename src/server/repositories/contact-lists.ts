import "server-only";
import { and, arrayContains, asc, count, desc, eq, inArray, isNull, not, sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import { campaign, campaignRecipient, contact } from "@/server/db/schema";
import { contactLimits } from "@/server/domain/contacts/contact-options";

/*
 * Contact lists are the contacts' tags under a friendlier name (see
 * `src/server/domain/contacts/lists.ts`). A list exists while at least one
 * contact is on it.
 */

export interface ContactListSummary {
  name: string;
  members: number;
  /**
   * The newest of the artist's campaigns that had someone from the list in
   * it. Lists are labels, so this is "these people were in", not "picked by
   * list". Sample campaigns are made up and never count.
   */
  lastCampaign: { id: string; name: string; createdAt: Date } | null;
}

const active = (workspaceId: string) =>
  and(eq(contact.workspaceId, workspaceId), isNull(contact.archivedAt));

export async function listContactLists(workspaceId: string): Promise<ContactListSummary[]> {
  return summaries(workspaceId);
}

/** One list, or null when nobody active is on it (a list exists only through its people). */
export async function getContactList(
  workspaceId: string,
  name: string,
): Promise<ContactListSummary | null> {
  const [list] = await summaries(workspaceId, name);
  return list ?? null;
}

/**
 * The lists with how many people a campaign could have from each: sample
 * people are made up, so they do not count.
 */
export async function countPeopleByList(
  workspaceId: string,
): Promise<{ name: string; people: number }[]> {
  const name = sql<string>`unnest(${contact.tags})`.as("list_name");
  const tagged = db()
    .select({ name })
    .from(contact)
    .where(and(active(workspaceId), eq(contact.isSample, false)))
    .as("tagged");
  return db()
    .select({ name: tagged.name, people: count() })
    .from(tagged)
    .groupBy(tagged.name)
    .orderBy(asc(tagged.name));
}

async function summaries(workspaceId: string, only?: string): Promise<ContactListSummary[]> {
  const scope = only
    ? and(active(workspaceId), arrayContains(contact.tags, [only]))
    : active(workspaceId);
  // Not "name": the campaign join has a column of that name too.
  const name = sql<string>`unnest(${contact.tags})`.as("list_name");
  const tagged = db().select({ id: contact.id, name }).from(contact).where(scope).as("tagged");
  const named = only ? eq(tagged.name, only) : undefined;
  const [counts, latest] = await Promise.all([
    db()
      .select({ name: tagged.name, members: count() })
      .from(tagged)
      .where(named)
      .groupBy(tagged.name)
      .orderBy(asc(tagged.name)),
    db()
      .selectDistinctOn([tagged.name], {
        list: tagged.name,
        id: campaign.id,
        name: campaign.name,
        createdAt: campaign.createdAt,
      })
      .from(tagged)
      .innerJoin(
        campaignRecipient,
        and(
          eq(campaignRecipient.workspaceId, workspaceId),
          eq(campaignRecipient.contactId, tagged.id),
        ),
      )
      .innerJoin(
        campaign,
        and(
          eq(campaign.workspaceId, workspaceId),
          eq(campaign.id, campaignRecipient.campaignId),
          eq(campaign.isSample, false),
        ),
      )
      .where(named)
      .orderBy(tagged.name, desc(campaign.createdAt), desc(campaign.id)),
  ]);
  const lastByList = new Map(latest.map(({ list, ...last }) => [list, last] as const));
  return counts.map((row) => ({ ...row, lastCampaign: lastByList.get(row.name) ?? null }));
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
      // Sample people are made up and never messaged, so a list has no use for them.
      eq(contact.isSample, false),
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
