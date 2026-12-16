import "server-only";
import { and, eq, inArray, isNotNull } from "drizzle-orm";
import { db } from "@/server/db/client";
import { campaignRecipient, feedback, listenLink } from "@/server/db/schema";
import { warmthOf, type LinkActivity, type Warmth } from "@/server/domain/contacts/warmth";

/**
 * How warm each contact is, from the listening links they were sent. Only
 * delivered links count (a token is issued when the message goes out), and
 * contacts who never got one are left out of the map.
 */
export async function contactWarmth(
  workspaceId: string,
  contactIds?: readonly string[],
): Promise<Map<string, Warmth>> {
  if (contactIds !== undefined && contactIds.length === 0) return new Map();
  const rows = await db()
    .select({
      contactId: campaignRecipient.contactId,
      sentAt: listenLink.tokenIssuedAt,
      firstViewedAt: listenLink.firstViewedAt,
      plays: listenLink.plays,
      maxDepthPercent: listenLink.maxDepthPercent,
      completedAt: listenLink.completedAt,
      willPlay: feedback.willPlay,
    })
    .from(listenLink)
    .innerJoin(
      campaignRecipient,
      and(
        eq(campaignRecipient.workspaceId, listenLink.workspaceId),
        eq(campaignRecipient.id, listenLink.campaignRecipientId),
      ),
    )
    .leftJoin(
      feedback,
      and(
        eq(feedback.workspaceId, listenLink.workspaceId),
        eq(feedback.listenLinkId, listenLink.id),
      ),
    )
    .where(
      and(
        eq(listenLink.workspaceId, workspaceId),
        isNotNull(listenLink.tokenIssuedAt),
        isNotNull(campaignRecipient.contactId),
        contactIds === undefined
          ? undefined
          : inArray(campaignRecipient.contactId, [...contactIds]),
      ),
    );

  const byContact = new Map<string, LinkActivity[]>();
  for (const row of rows) {
    if (row.contactId === null || row.sentAt === null) continue;
    const links = byContact.get(row.contactId) ?? [];
    links.push({
      sentAt: row.sentAt,
      opened: row.firstViewedAt !== null,
      plays: row.plays,
      maxDepthPercent: row.maxDepthPercent,
      completed: row.completedAt !== null,
      willPlay: row.willPlay,
    });
    byContact.set(row.contactId, links);
  }
  return new Map([...byContact].map(([contactId, links]) => [contactId, warmthOf(links)]));
}
