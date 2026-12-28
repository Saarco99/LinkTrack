import "server-only";
import { and, asc, desc, eq, inArray, isNotNull, ne } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "@/server/db/client";
import {
  campaign,
  campaignRecipient,
  feedback,
  listenEvent,
  listenLink,
  listenLinkTrack,
  listenSession,
  message,
  messageTransition,
  release,
  releaseClick,
  reply,
  track,
} from "@/server/db/schema";
import type { DeliveryChannel } from "@/server/db/schema/contacts";
import type { BounceReason } from "@/server/domain/bounces";
import type { WillPlay } from "@/server/domain/listening/feedback";
import type { MessageState } from "@/server/domain/message-state";
import type { OwnAnswer } from "@/server/domain/page-questions";
import { releaseOfCampaign, subjectTitle, trackOfCampaign } from "./campaign-subject";
import { listOwnAnswers } from "./own-answers";

const eventTrack = alias(track, "event_track");

interface TimelineBase {
  id: string;
  happenedAt: Date;
  campaignName: string;
  /** The track's title, or the release's. */
  trackTitle: string;
  /** The track of the release this happened on. */
  releaseTrackTitle?: string;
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
        willPlay: WillPlay | null;
        /** Of a release: the answer for each track. `willPlay` is then their best. */
        trackAnswers: { title: string; willPlay: WillPlay }[];
        favoriteTitle: string | null;
        preferredVersion: string | null;
        comment: string | null;
        /** The question the comment answered; null when it is not known. */
        commentQuestion: string | null;
        /** To the artist's own questions, each with the question as it was asked. */
        ownAnswers: OwnAnswer[];
      }
    | { kind: "replied"; snippet: string | null }
    | { kind: "bounced"; reason: BounceReason }
    /** A press on a store button of an "Out now" page: an open, never a play. */
    | { kind: "release_link"; store: string }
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

/** "Will you play it?" per track of a release, by title. */
async function listTrackAnswers(
  workspaceId: string,
  linkIds: readonly string[],
): Promise<Map<string, { title: string; willPlay: WillPlay }[]>> {
  const byLink = new Map<string, { title: string; willPlay: WillPlay }[]>();
  if (linkIds.length === 0) return byLink;
  const rows = await db()
    .select({
      listenLinkId: listenLinkTrack.listenLinkId,
      title: track.title,
      willPlay: listenLinkTrack.willPlay,
    })
    .from(listenLinkTrack)
    .innerJoin(
      track,
      and(
        eq(track.workspaceId, listenLinkTrack.workspaceId),
        eq(track.id, listenLinkTrack.trackId),
      ),
    )
    .where(
      and(
        eq(listenLinkTrack.workspaceId, workspaceId),
        inArray(listenLinkTrack.listenLinkId, [...linkIds]),
        isNotNull(listenLinkTrack.willPlay),
      ),
    )
    .orderBy(asc(track.title));
  for (const { listenLinkId, title, willPlay } of rows) {
    if (willPlay === null) continue;
    byLink.set(listenLinkId, [...(byLink.get(listenLinkId) ?? []), { title, willPlay }]);
  }
  return byLink;
}

/** Every known message and listening milestone for a contact, newest first. */
export async function getContactTimeline(
  workspaceId: string,
  contactId: string,
): Promise<ContactTimelineEntry[]> {
  const database = db();
  const [transitions, listenEvents, feedbackRows, replies, bounces, storeClicks] =
    await Promise.all([
      database
        .select({
          id: messageTransition.id,
          happenedAt: messageTransition.createdAt,
          state: messageTransition.toState,
          campaignName: campaign.name,
          trackTitle: subjectTitle,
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
        .leftJoin(track, trackOfCampaign)
        .leftJoin(release, releaseOfCampaign)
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
          releaseTrackTitle: eventTrack.title,
          happenedAt: listenEvent.createdAt,
          campaignName: campaign.name,
          trackTitle: subjectTitle,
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
        .leftJoin(track, trackOfCampaign)
        .leftJoin(release, releaseOfCampaign)
        .leftJoin(
          eventTrack,
          and(
            eq(eventTrack.workspaceId, listenEvent.workspaceId),
            eq(eventTrack.id, listenEvent.trackId),
          ),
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
          preferredVersion: feedback.preferredVersion,
          comment: feedback.comment,
          commentQuestion: feedback.commentQuestion,
          listenLinkId: feedback.listenLinkId,
          favoriteTitle: eventTrack.title,
          campaignName: campaign.name,
          trackTitle: subjectTitle,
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
        .leftJoin(track, trackOfCampaign)
        .leftJoin(release, releaseOfCampaign)
        .leftJoin(
          eventTrack,
          and(
            eq(eventTrack.workspaceId, feedback.workspaceId),
            eq(eventTrack.id, feedback.favoriteTrackId),
          ),
        )
        .where(
          and(eq(feedback.workspaceId, workspaceId), eq(campaignRecipient.contactId, contactId)),
        )
        .orderBy(desc(feedback.updatedAt)),
      database
        .select({
          id: reply.id,
          happenedAt: reply.receivedAt,
          snippet: reply.snippet,
          campaignName: campaign.name,
          trackTitle: subjectTitle,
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
        .leftJoin(track, trackOfCampaign)
        .leftJoin(release, releaseOfCampaign)
        .where(and(eq(reply.workspaceId, workspaceId), eq(campaignRecipient.contactId, contactId)))
        .orderBy(desc(reply.receivedAt)),
      database
        .select({
          id: message.id,
          happenedAt: message.bouncedAt,
          reason: message.bounceReason,
          campaignName: campaign.name,
          trackTitle: subjectTitle,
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
        .leftJoin(track, trackOfCampaign)
        .leftJoin(release, releaseOfCampaign)
        .where(
          and(
            eq(message.workspaceId, workspaceId),
            eq(campaignRecipient.contactId, contactId),
            isNotNull(message.bouncedAt),
          ),
        ),
      database
        .select({
          id: releaseClick.id,
          happenedAt: releaseClick.createdAt,
          store: releaseClick.store,
          campaignName: campaign.name,
          trackTitle: subjectTitle,
          channel: campaignRecipient.channel,
        })
        .from(releaseClick)
        .innerJoin(
          listenLink,
          and(
            eq(listenLink.workspaceId, releaseClick.workspaceId),
            eq(listenLink.id, releaseClick.listenLinkId),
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
        .leftJoin(track, trackOfCampaign)
        .leftJoin(release, releaseOfCampaign)
        .where(
          and(
            eq(releaseClick.workspaceId, workspaceId),
            eq(campaignRecipient.contactId, contactId),
          ),
        ),
    ]);

  const [answers, ownAnswers] = await Promise.all([
    listTrackAnswers(
      workspaceId,
      feedbackRows.map((row) => row.listenLinkId),
    ),
    listOwnAnswers(
      workspaceId,
      feedbackRows.map((row) => row.id),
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
        ...(row.releaseTrackTitle === null ? {} : { releaseTrackTitle: row.releaseTrackTitle }),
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
      trackAnswers: answers.get(row.listenLinkId) ?? [],
      favoriteTitle: row.favoriteTitle,
      preferredVersion: row.preferredVersion,
      comment: row.comment,
      commentQuestion: row.commentQuestion,
      ownAnswers: ownAnswers.get(row.id) ?? [],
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
    ...storeClicks.map((row) => ({
      id: `release-click-${row.id}`,
      kind: "release_link" as const,
      happenedAt: row.happenedAt,
      campaignName: row.campaignName,
      trackTitle: row.trackTitle,
      channel: row.channel,
      store: row.store,
    })),
  ];
  return entries.sort((a, b) => b.happenedAt.getTime() - a.happenedAt.getTime());
}
