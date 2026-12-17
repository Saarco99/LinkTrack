import "server-only";
import { and, desc, eq, isNotNull, ne } from "drizzle-orm";
import { db } from "@/server/db/client";
import {
  campaign,
  campaignRecipient,
  feedback,
  listenEvent,
  listenLink,
  listenSession,
  message,
  messageTransition,
  reply,
  track,
} from "@/server/db/schema";
import type { DeliveryChannel } from "@/server/db/schema/contacts";
import type { BounceReason } from "@/server/domain/bounces";
import type { MessageState } from "@/server/domain/message-state";

interface TimelineBase {
  id: string;
  happenedAt: Date;
  campaignName: string;
  trackTitle: string;
  /** The same contact can get a campaign on several channels. */
  channel: DeliveryChannel;
}

export type ContactTimelineEntry = TimelineBase &
  (
    | { kind: "message_state"; state: MessageState }
    | { kind: "opened" | "played" | "downloaded" | "went_to_soundcloud" }
    | { kind: "listen_depth"; depthPercent: number }
    | {
        kind: "feedback";
        rating: number | null;
        willPlay: "yes" | "maybe" | "no" | null;
        comment: string | null;
      }
    | { kind: "replied"; snippet: string | null }
    | { kind: "bounced"; reason: BounceReason }
  );

const depthForEvent = (type: string): number | null => {
  switch (type) {
    case "progress_25":
      return 25;
    case "progress_50":
      return 50;
    case "progress_75":
      return 75;
    case "complete":
      return 100;
    default:
      return null;
  }
};

/** Every known message and listening milestone for a contact, newest first. */
export async function getContactTimeline(
  workspaceId: string,
  contactId: string,
): Promise<ContactTimelineEntry[]> {
  const database = db();
  const [transitions, listenEvents, feedbackRows, replies, bounces] = await Promise.all([
    database
      .select({
        id: messageTransition.id,
        happenedAt: messageTransition.createdAt,
        state: messageTransition.toState,
        campaignName: campaign.name,
        trackTitle: track.title,
        channel: campaignRecipient.channel,
      })
      .from(messageTransition)
      .innerJoin(
        message,
        and(
          eq(message.workspaceId, messageTransition.workspaceId),
          eq(message.id, messageTransition.messageId),
        ),
      )
      .innerJoin(
        campaignRecipient,
        and(
          eq(campaignRecipient.workspaceId, message.workspaceId),
          eq(campaignRecipient.id, message.campaignRecipientId),
        ),
      )
      .innerJoin(
        campaign,
        and(
          eq(campaign.workspaceId, campaignRecipient.workspaceId),
          eq(campaign.id, campaignRecipient.campaignId),
        ),
      )
      .innerJoin(
        track,
        and(eq(track.workspaceId, campaign.workspaceId), eq(track.id, campaign.trackId)),
      )
      .where(
        and(
          eq(messageTransition.workspaceId, workspaceId),
          eq(campaignRecipient.contactId, contactId),
        ),
      )
      .orderBy(desc(messageTransition.createdAt)),
    database
      .select({
        id: listenEvent.id,
        type: listenEvent.type,
        happenedAt: listenEvent.createdAt,
        campaignName: campaign.name,
        trackTitle: track.title,
        channel: campaignRecipient.channel,
      })
      .from(listenEvent)
      .innerJoin(
        listenSession,
        and(
          eq(listenSession.workspaceId, listenEvent.workspaceId),
          eq(listenSession.id, listenEvent.listenSessionId),
        ),
      )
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
      .innerJoin(
        track,
        and(eq(track.workspaceId, campaign.workspaceId), eq(track.id, campaign.trackId)),
      )
      .where(
        and(
          eq(listenEvent.workspaceId, workspaceId),
          eq(campaignRecipient.contactId, contactId),
          ne(listenEvent.type, "feedback"),
        ),
      )
      .orderBy(desc(listenEvent.createdAt)),
    database
      .select({
        id: feedback.id,
        happenedAt: feedback.updatedAt,
        rating: feedback.rating,
        willPlay: feedback.willPlay,
        comment: feedback.comment,
        campaignName: campaign.name,
        trackTitle: track.title,
        channel: campaignRecipient.channel,
      })
      .from(feedback)
      .innerJoin(
        listenLink,
        and(
          eq(listenLink.workspaceId, feedback.workspaceId),
          eq(listenLink.id, feedback.listenLinkId),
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
      .innerJoin(
        track,
        and(eq(track.workspaceId, campaign.workspaceId), eq(track.id, campaign.trackId)),
      )
      .where(and(eq(feedback.workspaceId, workspaceId), eq(campaignRecipient.contactId, contactId)))
      .orderBy(desc(feedback.updatedAt)),
    database
      .select({
        id: reply.id,
        happenedAt: reply.receivedAt,
        snippet: reply.snippet,
        campaignName: campaign.name,
        trackTitle: track.title,
        channel: campaignRecipient.channel,
      })
      .from(reply)
      .innerJoin(
        message,
        and(eq(message.workspaceId, reply.workspaceId), eq(message.id, reply.messageId)),
      )
      .innerJoin(
        campaignRecipient,
        and(
          eq(campaignRecipient.workspaceId, message.workspaceId),
          eq(campaignRecipient.id, message.campaignRecipientId),
        ),
      )
      .innerJoin(
        campaign,
        and(
          eq(campaign.workspaceId, campaignRecipient.workspaceId),
          eq(campaign.id, campaignRecipient.campaignId),
        ),
      )
      .innerJoin(
        track,
        and(eq(track.workspaceId, campaign.workspaceId), eq(track.id, campaign.trackId)),
      )
      .where(and(eq(reply.workspaceId, workspaceId), eq(campaignRecipient.contactId, contactId)))
      .orderBy(desc(reply.receivedAt)),
    database
      .select({
        id: message.id,
        happenedAt: message.bouncedAt,
        reason: message.bounceReason,
        campaignName: campaign.name,
        trackTitle: track.title,
        channel: campaignRecipient.channel,
      })
      .from(message)
      .innerJoin(
        campaignRecipient,
        and(
          eq(campaignRecipient.workspaceId, message.workspaceId),
          eq(campaignRecipient.id, message.campaignRecipientId),
        ),
      )
      .innerJoin(
        campaign,
        and(
          eq(campaign.workspaceId, campaignRecipient.workspaceId),
          eq(campaign.id, campaignRecipient.campaignId),
        ),
      )
      .innerJoin(
        track,
        and(eq(track.workspaceId, campaign.workspaceId), eq(track.id, campaign.trackId)),
      )
      .where(
        and(
          eq(message.workspaceId, workspaceId),
          eq(campaignRecipient.contactId, contactId),
          isNotNull(message.bouncedAt),
        ),
      ),
  ]);

  const entries: ContactTimelineEntry[] = [
    ...transitions.map((row) => ({
      id: `transition-${row.id}`,
      kind: "message_state" as const,
      happenedAt: row.happenedAt,
      campaignName: row.campaignName,
      trackTitle: row.trackTitle,
      channel: row.channel,
      state: row.state,
    })),
    ...listenEvents.flatMap((row): ContactTimelineEntry[] => {
      const base = {
        id: `event-${row.id}`,
        happenedAt: row.happenedAt,
        campaignName: row.campaignName,
        trackTitle: row.trackTitle,
        channel: row.channel,
      };
      if (row.type === "page_view") return [{ ...base, kind: "opened" }];
      if (row.type === "play_start") return [{ ...base, kind: "played" }];
      if (row.type === "download") return [{ ...base, kind: "downloaded" }];
      if (row.type === "soundcloud_open") return [{ ...base, kind: "went_to_soundcloud" }];
      const depthPercent = depthForEvent(row.type);
      return depthPercent === null ? [] : [{ ...base, kind: "listen_depth", depthPercent }];
    }),
    ...feedbackRows.map((row) => ({
      id: `feedback-${row.id}`,
      kind: "feedback" as const,
      happenedAt: row.happenedAt,
      campaignName: row.campaignName,
      trackTitle: row.trackTitle,
      channel: row.channel,
      rating: row.rating,
      willPlay: row.willPlay,
      comment: row.comment,
    })),
    ...replies.map((row) => ({
      id: `reply-${row.id}`,
      kind: "replied" as const,
      happenedAt: row.happenedAt,
      campaignName: row.campaignName,
      trackTitle: row.trackTitle,
      channel: row.channel,
      snippet: row.snippet,
    })),
    ...bounces.flatMap((row): ContactTimelineEntry[] =>
      row.happenedAt && row.reason
        ? [
            {
              id: `bounce-${row.id}`,
              kind: "bounced",
              happenedAt: row.happenedAt,
              campaignName: row.campaignName,
              trackTitle: row.trackTitle,
              channel: row.channel,
              reason: row.reason,
            },
          ]
        : [],
    ),
  ];
  return entries.sort((a, b) => b.happenedAt.getTime() - a.happenedAt.getTime());
}
