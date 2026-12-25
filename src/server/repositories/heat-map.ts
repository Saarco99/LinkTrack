import "server-only";
import { and, eq, isNotNull } from "drizzle-orm";
import { db } from "@/server/db/client";
import {
  campaign,
  campaignRecipient,
  listenLink,
  listenSession,
  listenSessionTrack,
} from "@/server/db/schema";
import type { HeardSession } from "@/server/domain/listening/heat-map";

/** One track: in all its campaigns, alone and inside releases, or in one campaign. */
export interface HeatMapScope {
  trackId: string;
  campaignId?: string;
}

const linkOfSession = and(
  eq(listenLink.workspaceId, listenSession.workspaceId),
  eq(listenLink.id, listenSession.listenLinkId),
);
const recipientOfLink = and(
  eq(campaignRecipient.workspaceId, listenLink.workspaceId),
  eq(campaignRecipient.id, listenLink.campaignRecipientId),
);

/**
 * The heard maps of every listening visit in the scope. A person is their
 * contact, so someone who got the track in two campaigns counts once; an
 * erased contact falls back to their link. Only checked maps are stored
 * (planHeard), so bots, the artist and seeks are already left out.
 *
 * A visit to a single track keeps its map on the session, a visit to a
 * release keeps one per track (see `listen_session_track`).
 */
export async function listHeardSessions(
  workspaceId: string,
  { trackId, campaignId }: HeatMapScope,
): Promise<HeardSession[]> {
  const person = { listenLinkId: listenLink.id, contactId: campaignRecipient.contactId };
  const [alone, inReleases] = await Promise.all([
    db()
      .select({
        ...person,
        heard: listenSession.heard,
        lengthMs: listenSession.heardLengthMs,
      })
      .from(listenSession)
      .innerJoin(listenLink, linkOfSession)
      .innerJoin(campaignRecipient, recipientOfLink)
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
          eq(campaign.trackId, trackId),
          campaignId === undefined ? undefined : eq(campaign.id, campaignId),
        ),
      ),
    db()
      .select({
        ...person,
        heard: listenSessionTrack.heard,
        lengthMs: listenSessionTrack.heardLengthMs,
      })
      .from(listenSessionTrack)
      .innerJoin(
        listenSession,
        and(
          eq(listenSession.workspaceId, listenSessionTrack.workspaceId),
          eq(listenSession.id, listenSessionTrack.listenSessionId),
        ),
      )
      .innerJoin(listenLink, linkOfSession)
      .innerJoin(campaignRecipient, recipientOfLink)
      .where(
        and(
          eq(listenSessionTrack.workspaceId, workspaceId),
          eq(listenSessionTrack.trackId, trackId),
          isNotNull(listenSessionTrack.heard),
          campaignId === undefined ? undefined : eq(campaignRecipient.campaignId, campaignId),
        ),
      ),
  ]);
  return [...alone, ...inReleases].map((row) => ({
    personKey: row.contactId ?? `link:${row.listenLinkId}`,
    runs: row.heard ?? [],
    lengthMs: row.lengthMs,
  }));
}
