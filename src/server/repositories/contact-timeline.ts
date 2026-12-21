import "server-only";
import { and, asc, desc, eq, inArray, isNotNull, ne } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "@/server/db/client";
import {
  campaign,
  campaignRecipient,
  feedback,
  feedbackAnswer,
  listenEvent,
  listenLink,
  listenLinkTrack,
  listenSession,
  message,
  messageTransition,
  release,
  reply,
  track,
} from "@/server/db/schema";
import type { DeliveryChannel } from "@/server/db/schema/contacts";
import type { BounceReason } from "@/server/domain/bounces";
import type { WillPlay } from "@/server/domain/listening/feedback";
import type { MessageState } from "@/server/domain/message-state";
import { releaseOfCampaign, subjectTitle, trackOfCampaign } from "./campaign-subject";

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
        comment: string | null;
      }
    | {
        kind: "answered";
        /** Answers to the artist's own questions, each with the question as it was asked. */
        answers: { questionText: string; answer: string }[];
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

/** One entry per link with answers to the artist's own questions, at the latest answer. */
async function listAnswered(
  workspaceId: string,
  contactId: string,
): Promise<Extract<ContactTimelineEntry, { kind: "answered" }>[]> {
  const rows = await db()
    .select({
      listenLinkId: feedbackAnswer.listenLinkId,
      questionText: feedbackAnswer.questionText,
      answer: feedbackAnswer.answer,
      answeredAt: feedbackAnswer.updatedAt,
      campaignName: campaign.name,
      trackTitle: subjectTitle,
      channel: campaignRecipient.channel,
    })
    .from(feedbackAnswer)
    .innerJoin(
      listenLink,
      and(
        eq(listenLink.workspaceId, feedbackAnswer.workspaceId),
        eq(listenLink.id, feedbackAnswer.listenLinkId),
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
      and(eq(feedbackAnswer.workspaceId, workspaceId), eq(campaignRecipient.contactId, contactId)),
    )
    .orderBy(asc(feedbackAnswer.createdAt), asc(feedbackAnswer.questionId));
  const byLink = new Map<string, Extract<ContactTimelineEntry, { kind: "answered" }>>();
  for (const { listenLinkId, questionText, answer, answeredAt, ...about } of rows) {
    const entry = byLink.get(listenLinkId) ?? {
      id: `answers-${listenLinkId}`,
      kind: "answered" as const,
      happenedAt: answeredAt,
      ...about,
      answers: [],
    };
    entry.answers.push({ questionText, answer });
    if (answeredAt > entry.happenedAt) entry.happenedAt = answeredAt;
    byLink.set(listenLinkId, entry);
  }
  return [...byLink.values()];
}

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
        comment: feedback.comment,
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
      .where(and(eq(feedback.workspaceId, workspaceId), eq(campaignRecipient.contactId, contactId)))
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
  ]);

  const [answers, answered] = await Promise.all([
    listTrackAnswers(
      workspaceId,
      feedbackRows.map((row) => row.listenLinkId),
    ),
    listAnswered(workspaceId, contactId),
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
      comment: row.comment,
    })),
    ...answered,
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
