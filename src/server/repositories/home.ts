import "server-only";
import { and, eq, gt, isNull } from "drizzle-orm";
import { db } from "@/server/db/client";
import {
  artistProfile,
  campaign,
  channelAccount,
  contact,
  listenLink,
  message,
  track,
} from "@/server/db/schema";

export interface HomeSummary {
  tracks: number;
  contacts: number;
  campaigns: number;
  /** Written messages the artist has not approved yet. */
  awaitingApproval: number;
  /** Recipients who pressed play at least once. */
  listeners: number;
  hasProfile: boolean;
  hasEmailAccount: boolean;
}

/** The counts on the home page, each scoped to the workspace. */
export async function getHomeSummary(workspaceId: string): Promise<HomeSummary> {
  const database = db();
  const [tracks, contacts, campaigns, awaitingApproval, listeners, profiles, accounts] =
    await Promise.all([
      database.$count(track, and(eq(track.workspaceId, workspaceId), isNull(track.archivedAt))),
      database.$count(
        contact,
        and(eq(contact.workspaceId, workspaceId), isNull(contact.archivedAt)),
      ),
      database.$count(
        campaign,
        and(eq(campaign.workspaceId, workspaceId), isNull(campaign.archivedAt)),
      ),
      database.$count(
        message,
        and(eq(message.workspaceId, workspaceId), eq(message.state, "draft")),
      ),
      database.$count(
        listenLink,
        and(eq(listenLink.workspaceId, workspaceId), gt(listenLink.plays, 0)),
      ),
      database.$count(artistProfile, eq(artistProfile.workspaceId, workspaceId)),
      database.$count(channelAccount, eq(channelAccount.workspaceId, workspaceId)),
    ]);
  return {
    tracks,
    contacts,
    campaigns,
    awaitingApproval,
    listeners,
    hasProfile: profiles > 0,
    hasEmailAccount: accounts > 0,
  };
}
