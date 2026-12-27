import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { campaign, release, releaseTrack, track } from "@/server/db/schema";

/*
 * A campaign sends one track or one release. Lists left-join both with these
 * conditions and show `subjectTitle`; an inner join to the track alone would
 * silently drop every release campaign.
 */

export const trackOfCampaign = and(
  eq(track.workspaceId, campaign.workspaceId),
  eq(track.id, campaign.trackId),
);

export const releaseOfCampaign = and(
  eq(release.workspaceId, campaign.workspaceId),
  eq(release.id, campaign.releaseId),
);

/** The campaign's tracks: its one track, or every track of its release. */
export const releaseTrackOfCampaign = and(
  eq(releaseTrack.workspaceId, campaign.workspaceId),
  eq(releaseTrack.releaseId, campaign.releaseId),
);
export const tracksOfCampaign = and(
  eq(track.workspaceId, campaign.workspaceId),
  eq(track.id, sql`coalesce(${campaign.trackId}, ${releaseTrack.trackId})`),
);

/** The title of what the campaign sends: the release's, else the track's. */
export const subjectTitle = sql<string>`coalesce(${release.title}, ${track.title})`;
