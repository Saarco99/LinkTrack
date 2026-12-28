import "server-only";
import { and, asc, desc, eq, exists, inArray, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "@/server/db/client";
import {
  campaign,
  campaignRecipient,
  contact,
  feedback,
  listenLink,
  listenLinkTrack,
  message,
  release,
  releaseTrack,
  reply,
  track,
} from "@/server/db/schema";
import type { DeliveryChannel } from "@/server/db/schema/contacts";
import type { BounceReason } from "@/server/domain/bounces";
import type { WillPlay } from "@/server/domain/listening/feedback";
import type { MessageState } from "@/server/domain/message-state";
import type { OwnAnswer } from "@/server/domain/page-questions";
import type { ReportTrack, TrackListening } from "@/server/domain/release-report";
import { releaseOfCampaign, subjectTitle, trackOfCampaign } from "./campaign-subject";
import { listOwnAnswers } from "./own-answers";

const repliedMessage = alias(message, "replied_message");

export interface CampaignReportMessage {
  id: string;
  recipientId: string;
  /** The contact, or the campaign recipient once the contact is gone: one person. */
  personId: string;
  recipientName: string;
  /** A contact can be in a campaign on several channels; each has its own row and link. */
  channel: DeliveryChannel;
  state: MessageState;
  sentAt: Date | null;
  opened: boolean;
  wentToSoundCloud: boolean;
  plays: number;
  maxDepthPercent: number;
  completed: boolean;
  gaveFeedback: boolean;
  feedbackRating: number | null;
  feedbackWillPlay: WillPlay | null;
  preferredVersion: string | null;
  comment: string | null;
  /** The question the comment answered; null when it is not known. */
  commentQuestion: string | null;
  /** To the artist's own questions, each with the question as it was asked. */
  ownAnswers: OwnAnswer[];
  /** What they did on each track of a release, for the tracks they touched. */
  tracks: ReadonlyMap<string, TrackListening>;
  favoriteTrackId: string | null;
  replied: boolean;
  canDownload: boolean;
  downloads: number;
  /** Why the email came back undelivered; null when it did not. */
  bounceReason: BounceReason | null;
}

export interface CampaignReport {
  id: string;
  name: string;
  /** The track's title, or the release's. */
  trackTitle: string;
  trackVersion: string | null;
  /** The release's tracks in order; null when the campaign sends one track. */
  releaseTracks: ReportTrack[] | null;
  messages: CampaignReportMessage[];
}

/**
 * The tracks of the release now, in order, then the ones that left it but
 * were listened to: their numbers are real and stay.
 */
async function listReportTracks(
  workspaceId: string,
  releaseId: string,
  heardTrackIds: ReadonlySet<string>,
): Promise<ReportTrack[]> {
  const current = await db()
    .select({ id: track.id, title: track.title, version: track.version })
    .from(releaseTrack)
    .innerJoin(
      track,
      and(eq(track.workspaceId, releaseTrack.workspaceId), eq(track.id, releaseTrack.trackId)),
    )
    .where(and(eq(releaseTrack.workspaceId, workspaceId), eq(releaseTrack.releaseId, releaseId)))
    .orderBy(asc(releaseTrack.position));
  const left = [...heardTrackIds].filter((id) => !current.some((row) => row.id === id));
  const removed =
    left.length === 0
      ? []
      : await db()
          .select({ id: track.id, title: track.title, version: track.version })
          .from(track)
          .where(and(eq(track.workspaceId, workspaceId), inArray(track.id, left)))
          .orderBy(asc(track.title));
  return [
    ...current.map((row) => ({ ...row, removed: false })),
    ...removed.map((row) => ({ ...row, removed: true })),
  ];
}

/** Each link's numbers per track of a release campaign. */
async function listTrackListening(
  workspaceId: string,
  campaignId: string,
): Promise<Map<string, Map<string, TrackListening>>> {
  const rows = await db()
    .select({
      listenLinkId: listenLinkTrack.listenLinkId,
      trackId: listenLinkTrack.trackId,
      plays: listenLinkTrack.plays,
      maxDepthPercent: listenLinkTrack.maxDepthPercent,
      completedAt: listenLinkTrack.completedAt,
      downloads: listenLinkTrack.downloads,
      willPlay: listenLinkTrack.willPlay,
    })
    .from(listenLinkTrack)
    .innerJoin(
      listenLink,
      and(
        eq(listenLink.workspaceId, listenLinkTrack.workspaceId),
        eq(listenLink.id, listenLinkTrack.listenLinkId),
      ),
    )
    .innerJoin(
      campaignRecipient,
      and(
        eq(campaignRecipient.workspaceId, listenLink.workspaceId),
        eq(campaignRecipient.id, listenLink.campaignRecipientId),
      ),
    )
    .where(
      and(
        eq(listenLinkTrack.workspaceId, workspaceId),
        eq(campaignRecipient.campaignId, campaignId),
      ),
    );
  const byLink = new Map<string, Map<string, TrackListening>>();
  for (const { listenLinkId, trackId, completedAt, ...numbers } of rows) {
    const tracks = byLink.get(listenLinkId) ?? new Map<string, TrackListening>();
    tracks.set(trackId, { ...numbers, completed: completedAt !== null });
    byLink.set(listenLinkId, tracks);
  }
  return byLink;
}

const NO_TRACKS: ReadonlyMap<string, TrackListening> = new Map();

/** Campaign results and recipient-level CSV data scoped to the current workspace. */
export async function getCampaignReport(
  workspaceId: string,
  campaignId: string,
): Promise<CampaignReport | null> {
  const database = db();
  // A reply to the follow-up counts too: the row stands for the recipient.
  const hasReply = exists(
    database
      .select({ one: sql`1` })
      .from(reply)
      .innerJoin(
        repliedMessage,
        and(
          eq(repliedMessage.workspaceId, reply.workspaceId),
          eq(repliedMessage.id, reply.messageId),
        ),
      )
      .where(
        and(
          eq(reply.workspaceId, campaignRecipient.workspaceId),
          eq(repliedMessage.campaignRecipientId, campaignRecipient.id),
        ),
      ),
  );
  const rows = await database
    .select({
      campaignId: campaign.id,
      campaignName: campaign.name,
      releaseId: campaign.releaseId,
      listenLinkId: listenLink.id,
      trackTitle: subjectTitle,
      trackVersion: track.version,
      messageId: message.id,
      recipientId: campaignRecipient.id,
      contactId: campaignRecipient.contactId,
      recipientName: sql<string>`coalesce(${contact.name}, ${campaignRecipient.displayNameSnapshot}, '')`,
      channel: campaignRecipient.channel,
      state: message.state,
      sentAt: message.sentAt,
      firstViewedAt: listenLink.firstViewedAt,
      soundcloudOpenedAt: listenLink.soundcloudOpenedAt,
      plays: sql<number>`coalesce(${listenLink.plays}, 0)`,
      maxDepthPercent: sql<number>`coalesce(${listenLink.maxDepthPercent}, 0)`,
      completedAt: listenLink.completedAt,
      canDownload: sql<boolean>`coalesce(${listenLink.allowDownload}, false)`,
      downloads: sql<number>`coalesce(${listenLink.downloads}, 0)`,
      feedbackId: feedback.id,
      feedbackRating: feedback.rating,
      feedbackWillPlay: feedback.willPlay,
      preferredVersion: feedback.preferredVersion,
      comment: feedback.comment,
      commentQuestion: feedback.commentQuestion,
      favoriteTrackId: feedback.favoriteTrackId,
      replied: hasReply,
      bounceReason: message.bounceReason,
    })
    .from(campaign)
    .leftJoin(track, trackOfCampaign)
    .leftJoin(release, releaseOfCampaign)
    .leftJoin(
      campaignRecipient,
      and(
        eq(campaignRecipient.workspaceId, campaign.workspaceId),
        eq(campaignRecipient.campaignId, campaign.id),
      ),
    )
    .leftJoin(
      message,
      and(
        eq(message.workspaceId, campaignRecipient.workspaceId),
        eq(message.campaignRecipientId, campaignRecipient.id),
        eq(message.kind, "initial"),
      ),
    )
    .leftJoin(
      contact,
      and(
        eq(contact.workspaceId, campaignRecipient.workspaceId),
        eq(contact.id, campaignRecipient.contactId),
      ),
    )
    .leftJoin(
      listenLink,
      and(
        eq(listenLink.workspaceId, campaignRecipient.workspaceId),
        eq(listenLink.campaignRecipientId, campaignRecipient.id),
      ),
    )
    .leftJoin(
      feedback,
      and(
        eq(feedback.workspaceId, listenLink.workspaceId),
        eq(feedback.listenLinkId, listenLink.id),
      ),
    )
    .where(and(eq(campaign.workspaceId, workspaceId), eq(campaign.id, campaignId)))
    .orderBy(
      desc(message.sentAt),
      asc(sql`lower(coalesce(${contact.name}, ${campaignRecipient.displayNameSnapshot}, ''))`),
    );
  const first = rows[0];
  if (!first) return null;
  const { releaseId } = first;
  const listening =
    releaseId === null
      ? new Map<string, Map<string, TrackListening>>()
      : await listTrackListening(workspaceId, campaignId);

  const ownAnswers = await listOwnAnswers(
    workspaceId,
    rows.flatMap(({ feedbackId }) => (feedbackId === null ? [] : [feedbackId])),
  );

  const messages: CampaignReportMessage[] = [];
  for (const row of rows) {
    if (!row.messageId || !row.state || !row.channel || !row.recipientId) continue;
    messages.push({
      id: row.messageId,
      recipientId: row.recipientId,
      personId: row.contactId ?? row.recipientId,
      recipientName: row.recipientName,
      channel: row.channel,
      state: row.state,
      sentAt: row.sentAt,
      opened: row.firstViewedAt !== null,
      wentToSoundCloud: row.soundcloudOpenedAt !== null,
      plays: row.plays,
      maxDepthPercent: row.maxDepthPercent,
      completed: row.completedAt !== null,
      gaveFeedback: row.feedbackId !== null,
      feedbackRating: row.feedbackRating,
      feedbackWillPlay: row.feedbackWillPlay,
      preferredVersion: row.preferredVersion,
      comment: row.comment,
      commentQuestion: row.commentQuestion,
      ownAnswers: (row.feedbackId && ownAnswers.get(row.feedbackId)) || [],
      tracks: (row.listenLinkId && listening.get(row.listenLinkId)) || NO_TRACKS,
      favoriteTrackId: row.favoriteTrackId,
      replied: Boolean(row.replied),
      canDownload: row.canDownload,
      downloads: row.downloads,
      bounceReason: row.bounceReason,
    });
  }
  return {
    id: first.campaignId,
    name: first.campaignName,
    trackTitle: first.trackTitle,
    trackVersion: first.trackVersion,
    releaseTracks:
      releaseId === null
        ? null
        : await listReportTracks(
            workspaceId,
            releaseId,
            new Set([...listening.values()].flatMap((tracks) => [...tracks.keys()])),
          ),
    messages,
  };
}
