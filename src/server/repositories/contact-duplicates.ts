import "server-only";
import { and, count, eq, inArray, isNull } from "drizzle-orm";
import { db } from "@/server/db/client";
import { pgErrorCode, PG_FOREIGN_KEY_VIOLATION } from "@/server/db/errors";
import { campaignRecipient, contact, contactDuplicateDismissal } from "@/server/db/schema";
import {
  findDuplicatePairs,
  pairKey,
  type DuplicatePair,
} from "@/server/domain/contacts/duplicates";

/** One side of a possible duplicate, with what the artist needs to tell them apart. */
export interface DuplicateContactView {
  id: string;
  name: string;
  alias: string | null;
  email: string | null;
  soundcloudUrl: string | null;
  soundcloudAvatarUrl: string | null;
  trackstackInboxUrl: string | null;
  instagramHandle: string | null;
  whatsappNumber: string | null;
  tags: string[];
  /** Campaigns this contact is a recipient of. */
  campaigns: number;
}

export interface DuplicateReview {
  pairs: DuplicatePair[];
  contacts: Map<string, DuplicateContactView>;
}

/** Possible duplicates among active contacts, minus the pairs the artist dismissed. */
export async function findContactDuplicates(workspaceId: string): Promise<DuplicateReview> {
  const pairs = await duplicatePairs(workspaceId);
  const ids = [...new Set(pairs.flatMap((pair) => [pair.a, pair.b]))];
  if (ids.length === 0) return { pairs, contacts: new Map() };

  const database = db();
  const [rows, recipientCounts] = await Promise.all([
    database
      .select({
        id: contact.id,
        name: contact.name,
        alias: contact.alias,
        email: contact.email,
        soundcloudUrl: contact.soundcloudUrl,
        soundcloudAvatarUrl: contact.soundcloudAvatarUrl,
        trackstackInboxUrl: contact.trackstackInboxUrl,
        instagramHandle: contact.instagramHandle,
        whatsappNumber: contact.whatsappNumber,
        tags: contact.tags,
      })
      .from(contact)
      .where(and(eq(contact.workspaceId, workspaceId), inArray(contact.id, ids))),
    database
      .select({ contactId: campaignRecipient.contactId, campaigns: count() })
      .from(campaignRecipient)
      .where(
        and(
          eq(campaignRecipient.workspaceId, workspaceId),
          inArray(campaignRecipient.contactId, ids),
        ),
      )
      .groupBy(campaignRecipient.contactId),
  ]);
  const campaigns = new Map(recipientCounts.map((row) => [row.contactId, row.campaigns]));
  return {
    pairs,
    contacts: new Map(
      rows.map((row) => [row.id, { ...row, campaigns: campaigns.get(row.id) ?? 0 }]),
    ),
  };
}

/** How many possible duplicates are waiting, for the notice on the contact list. */
export async function countContactDuplicates(workspaceId: string): Promise<number> {
  return (await duplicatePairs(workspaceId)).length;
}

async function duplicatePairs(workspaceId: string): Promise<DuplicatePair[]> {
  const database = db();
  const [candidates, dismissals] = await Promise.all([
    database
      .select({
        id: contact.id,
        name: contact.name,
        alias: contact.alias,
        emailNormalized: contact.emailNormalized,
        soundcloudUrlNormalized: contact.soundcloudUrlNormalized,
        instagramHandle: contact.instagramHandle,
        whatsappNumber: contact.whatsappNumber,
      })
      .from(contact)
      // Sample contacts are fictional: never offered as someone's duplicate.
      .where(
        and(
          eq(contact.workspaceId, workspaceId),
          isNull(contact.archivedAt),
          eq(contact.isSample, false),
        ),
      ),
    database
      .select({ a: contactDuplicateDismissal.contactAId, b: contactDuplicateDismissal.contactBId })
      .from(contactDuplicateDismissal)
      .where(eq(contactDuplicateDismissal.workspaceId, workspaceId)),
  ]);
  return findDuplicatePairs(candidates, new Set(dismissals.map((row) => pairKey(row.a, row.b))));
}

/** The artist says these two are different people. False when either is not in the workspace. */
export async function dismissDuplicatePair(
  workspaceId: string,
  first: string,
  second: string,
): Promise<boolean> {
  if (first === second) return false;
  const [contactAId, contactBId] = first < second ? [first, second] : [second, first];
  try {
    await db()
      .insert(contactDuplicateDismissal)
      .values({ workspaceId, contactAId, contactBId })
      .onConflictDoNothing();
    return true;
  } catch (error) {
    // The composite foreign keys refuse a contact of another workspace.
    if (pgErrorCode(error) === PG_FOREIGN_KEY_VIOLATION) return false;
    throw error;
  }
}
