import "server-only";
import { and, desc, eq, gt, isNotNull, isNull, or, sql, type SQL } from "drizzle-orm";
import { db } from "@/server/db/client";
import {
  artistProfile,
  campaign,
  campaignRecipient,
  feedback,
  listenLink,
  message,
  release,
  track,
  user,
} from "@/server/db/schema";
import { PLATFORM_ADMIN_ROLE } from "@/server/domain/admin-access";
import { releaseOfCampaign, trackOfCampaign } from "./campaign-subject";
import { testerCondition } from "./testers";

/*
 * What artists sent to the address of an account (ADR-0011). This is the only
 * query that looks for messages across workspaces, and `linksSentTo` is the
 * one place that says whose a promo is: the list and every page and sound
 * behind it ask it.
 */

/** Before the list is open to everybody: an admin, or somebody on the list of testers for it. */
export async function triesSentToYou(userId: string): Promise<boolean> {
  const [row] = await db()
    .select({ id: user.id })
    .from(user)
    .where(
      and(
        eq(user.id, userId),
        or(eq(user.platformRole, PLATFORM_ADMIN_ROLE), testerCondition("sentToYou")),
      ),
    );
  return row !== undefined;
}

/** The person, also after the artist merged their two entries; null once they deleted them. */
const person = sql<string>`coalesce(${campaignRecipient.contactId}, ${campaignRecipient.mergedContactId})`;

/**
 * The links of the emails that went out to the confirmed address of this
 * account, one row each, whether they still open or not. The address is read
 * from the account here, so one that changed or lost its confirmation ends the
 * access with the next question.
 */
function linksSentTo(userId: string, which?: SQL) {
  return db()
    .select({
      id: listenLink.id,
      workspaceId: listenLink.workspaceId,
      campaignRecipientId: listenLink.campaignRecipientId,
      campaignId: campaignRecipient.campaignId,
      contactId: sql<string>`${person}`.as("person_id"),
      expiresAt: listenLink.expiresAt,
      revokedAt: listenLink.revokedAt,
      allowDownload: listenLink.allowDownload,
      playLimit: listenLink.playLimit,
      plays: listenLink.plays,
      firstViewedAt: listenLink.firstViewedAt,
      sentAt: sql<Date>`max(${message.sentAt})`.mapWith(message.sentAt).as("last_sent_at"),
    })
    .from(user)
    .innerJoin(message, eq(sql`lower(${message.toAddress})`, sql`lower(${user.email})`))
    .innerJoin(
      campaignRecipient,
      and(
        eq(campaignRecipient.workspaceId, message.workspaceId),
        eq(campaignRecipient.id, message.campaignRecipientId),
      ),
    )
    .innerJoin(
      listenLink,
      and(
        eq(listenLink.workspaceId, campaignRecipient.workspaceId),
        eq(listenLink.campaignRecipientId, campaignRecipient.id),
      ),
    )
    .where(
      and(
        eq(user.id, userId),
        eq(user.emailVerified, true),
        eq(campaignRecipient.channel, "email"),
        eq(message.state, "sent"),
        isNotNull(message.sentAt),
        isNull(message.bouncedAt),
        // An email without the link in it gave them nothing to open.
        isNotNull(listenLink.tokenIssuedAt),
        isNotNull(person),
        which,
      ),
    )
    .groupBy(listenLink.id, campaignRecipient.id)
    .as("sent");
}

const campaignOf = (sent: ReturnType<typeof linksSentTo>) =>
  and(eq(campaign.workspaceId, sent.workspaceId), eq(campaign.id, sent.campaignId));

/** The link with this id when it was sent to this account, whether it still opens or not. */
export async function findLinkSentTo(userId: string, listenLinkId: string) {
  const sent = linksSentTo(userId, eq(listenLink.id, listenLinkId));
  const [row] = await db()
    .select({
      id: sent.id,
      workspaceId: sent.workspaceId,
      campaignRecipientId: sent.campaignRecipientId,
      contactId: sent.contactId,
      expiresAt: sent.expiresAt,
      revokedAt: sent.revokedAt,
      allowDownload: sent.allowDownload,
      feedbackBeforeDownload: campaign.feedbackBeforeDownload,
      playLimit: sent.playLimit,
      plays: sent.plays,
    })
    .from(sent)
    .innerJoin(campaign, campaignOf(sent));
  return row ?? null;
}
export type SentLink = NonNullable<Awaited<ReturnType<typeof findLinkSentTo>>>;

export interface SentRow {
  linkId: string;
  workspaceId: string;
  contactId: string;
  /** The single track; null for a release. */
  trackId: string | null;
  title: string;
  version: string | null;
  isRelease: boolean;
  /** As the listening page names them. */
  artist: string | null;
  /** The track whose artwork stands for the promo; null without any. */
  artworkTrackId: string | null;
  sentAt: Date;
  expiresAt: Date;
  /** The track is out: the link shows where to find it. */
  isOut: boolean;
  opened: boolean;
  playLimit: number | null;
  plays: number;
  rating: number | null;
}

/** The newest promos sent to this account whose link opens now, one row for each link. */
export async function listSentTo(userId: string, now: Date, limit: number): Promise<SentRow[]> {
  const sent = linksSentTo(
    userId,
    // Like `isListenLinkOpen` in the domain.
    and(isNull(listenLink.revokedAt), gt(listenLink.expiresAt, now)),
  );
  // The tracks of a release, as its listening page shows them.
  const onRelease = sql`from release_track rt join track t on t.id = rt.track_id and t.workspace_id = rt.workspace_id
    where rt.workspace_id = ${campaign.workspaceId} and rt.release_id = ${campaign.releaseId}`;
  return db()
    .select({
      linkId: sent.id,
      workspaceId: sent.workspaceId,
      contactId: sent.contactId,
      trackId: sql<string | null>`case when ${campaign.releaseId} is null then ${track.id} end`,
      title: sql<string>`coalesce(${release.title}, ${track.title})`,
      version: track.version,
      isRelease: sql<boolean>`${campaign.releaseId} is not null`,
      artist: sql<string | null>`coalesce(
        case when ${campaign.releaseId} is null then ${track.artistDisplay}
          else (select case when count(distinct coalesce(t.artist_display, '')) = 1 then max(t.artist_display) end ${onRelease}) end,
        ${artistProfile.displayName})`,
      artworkTrackId: sql<string | null>`case when ${campaign.releaseId} is null
        then case when ${track.artworkUrl} is not null then ${track.id} end
        else (select t.id ${onRelease} and t.artwork_url is not null order by rt.position limit 1) end`,
      sentAt: sent.sentAt,
      expiresAt: sql<Date>`${sent.expiresAt}`.mapWith(listenLink.expiresAt),
      isOut: sql<boolean>`${campaign.releaseId} is null and ${track.releasedAt} is not null`,
      opened: sql<boolean>`${sent.firstViewedAt} is not null`,
      playLimit: sent.playLimit,
      plays: sent.plays,
      rating: feedback.rating,
    })
    .from(sent)
    .innerJoin(campaign, campaignOf(sent))
    .leftJoin(release, releaseOfCampaign)
    .leftJoin(track, trackOfCampaign)
    .leftJoin(artistProfile, eq(artistProfile.workspaceId, sent.workspaceId))
    .leftJoin(
      feedback,
      and(eq(feedback.workspaceId, sent.workspaceId), eq(feedback.listenLinkId, sent.id)),
    )
    .orderBy(desc(sent.sentAt), desc(sent.id))
    .limit(limit);
}
