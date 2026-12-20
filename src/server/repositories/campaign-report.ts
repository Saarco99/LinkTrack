import "server-only";
import { and, asc, desc, eq, exists, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "@/server/db/client";
import {
  campaign,
  campaignRecipient,
  contact,
  feedback,
  listenLink,
  message,
  release,
  reply,
  track,
} from "@/server/db/schema";
import type { DeliveryChannel } from "@/server/db/schema/contacts";
import type { BounceReason } from "@/server/domain/bounces";
import type { MessageState } from "@/server/domain/message-state";
import { releaseOfCampaign, subjectTitle, trackOfCampaign } from "./campaign-subject";

const repliedMessage = alias(message, "replied_message");

export interface CampaignReportMessage {
  id: string;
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
  feedbackWillPlay: "yes" | "maybe" | "no" | null;
  replied: boolean;
  /** Why the email came back undelivered; null when it did not. */
  bounceReason: BounceReason | null;
}

export interface CampaignReport {
  id: string;
  name: string;
  trackTitle: string;
  trackVersion: string | null;
  messages: CampaignReportMessage[];
}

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
      feedbackId: feedback.id,
      feedbackRating: feedback.rating,
      feedbackWillPlay: feedback.willPlay,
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

  const messages: CampaignReportMessage[] = [];
  for (const row of rows) {
    if (!row.messageId || !row.state || !row.channel || !row.recipientId) continue;
    messages.push({
      id: row.messageId,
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
      replied: Boolean(row.replied),
      bounceReason: row.bounceReason,
    });
  }
  return {
    id: first.campaignId,
    name: first.campaignName,
    trackTitle: first.trackTitle,
    trackVersion: first.trackVersion,
    messages,
  };
}
