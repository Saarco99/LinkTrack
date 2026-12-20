import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { campaign, release, track } from "@/server/db/schema";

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

/** The title of what the campaign sends: the release's, else the track's. */
export const subjectTitle = sql<string>`coalesce(${release.title}, ${track.title})`;
