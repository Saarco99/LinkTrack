import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import { campaign, release, releaseTrack, track } from "@/server/db/schema";
import type { CampaignSubject } from "@/server/domain/campaign-subject";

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

/** The title a campaign is named after; a track's with its version. Null when it is gone. */
export async function subjectName(
  workspaceId: string,
  subject: CampaignSubject,
): Promise<string | null> {
  if (subject.releaseId !== undefined) {
    const [row] = await db()
      .select({ title: release.title })
      .from(release)
      .where(and(eq(release.workspaceId, workspaceId), eq(release.id, subject.releaseId)));
    return row?.title ?? null;
  }
  const [row] = await db()
    .select({ title: track.title, version: track.version })
    .from(track)
    .where(and(eq(track.workspaceId, workspaceId), eq(track.id, subject.trackId)));
  if (!row) return null;
  return row.version ? `${row.title} (${row.version})` : row.title;
}
