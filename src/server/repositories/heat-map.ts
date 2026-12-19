import "server-only";
import { and, eq, isNotNull } from "drizzle-orm";
import { db } from "@/server/db/client";
import { campaign, campaignRecipient, listenLink, listenSession } from "@/server/db/schema";
import type { HeardSession } from "@/server/domain/listening/heat-map";

/** All campaigns of one track, or one campaign. */
export type HeatMapScope = { trackId: string } | { campaignId: string };

/**
 * The heard maps of every listening visit in the scope. A person is their
 * contact, so someone who got the track in two campaigns counts once; an
 * erased contact falls back to their link. Only checked maps are stored
 * (planHeard), so bots, the artist and seeks are already left out.
 */
export async function listHeardSessions(
  workspaceId: string,
  scope: HeatMapScope,
): Promise<HeardSession[]> {
  const rows = await db()
    .select({
      listenLinkId: listenLink.id,
      contactId: campaignRecipient.contactId,
      heard: listenSession.heard,
    })
    .from(listenSession)
    .innerJoin(
      listenLink,
      and(
        eq(listenLink.workspaceId, listenSession.workspaceId),
        eq(listenLink.id, listenSession.listenLinkId),
      ),
    )
    .innerJoin(
      campaignRecipient,
      and(
        eq(campaignRecipient.workspaceId, listenLink.workspaceId),
        eq(campaignRecipient.id, listenLink.campaignRecipientId),
      ),
    )
    .innerJoin(
      campaign,
      and(
        eq(campaign.workspaceId, campaignRecipient.workspaceId),
        eq(campaign.id, campaignRecipient.campaignId),
      ),
    )
    .where(
      and(
        eq(listenSession.workspaceId, workspaceId),
        isNotNull(listenSession.heard),
        "trackId" in scope
          ? eq(campaign.trackId, scope.trackId)
          : eq(campaign.id, scope.campaignId),
      ),
    );
  return rows.map((row) => ({
    personKey: row.contactId ?? `link:${row.listenLinkId}`,
    runs: row.heard ?? [],
  }));
}
