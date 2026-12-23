import "server-only";
import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, ne, or } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "@/server/db/client";
import {
  campaign,
  campaignRecipient,
  channelAccount,
  contact,
  feedback,
  listenEvent,
  listenLink,
  listenSession,
  message,
  release,
  reply,
  track,
  workspace,
} from "@/server/db/schema";
import { localDateIn } from "@/server/domain/release-day";
import { isFirstPlayOfVisit } from "./first-play";
import { findThanksCampaign } from "./release-day";
import { messageInSample, notSampleMessage } from "./sample-data";
import { releaseOfCampaign, subjectTitle, trackOfCampaign } from "./campaign-subject";

export interface HomeSummary {
  /**
   * The squares show the sample data: the artist has nothing of their own yet.
   * From the first own track, contact or campaign they count only real rows;
   * the two are never added up.
   */
  isSample: boolean;
  tracks: number;
  contacts: number;
  campaigns: number;
  /** Written messages the artist has not approved yet. */
  awaitingApproval: number;
  /** Recipients with at least one play (more than 5 seconds heard, play.ts). */
  listeners: number;
  /** Approved SoundCloud, Trackstack and Instagram messages the artist still has to send by hand. */
  awaitingManual: number;
  /**
   * The getting-started steps always leave sample data out: a sample track or
   * a sample message does not mean the artist did that step.
   */
  realTracks: number;
  realContacts: number;
  hasWrittenMessage: boolean;
  hasSentMessage: boolean;
  latestCampaignId: string | null;
  hasEmailAccount: boolean;
}

export interface HomeActivity {
  id: string;
  messageId: string;
  contactName: string | null;
  trackTitle: string;
  /** For a play on a release: the track that visit played first. */
  releaseTrackTitle?: string;
  type: "opened" | "played" | "soundcloud" | "feedback" | "replied";
  happenedAt: Date;
  /** Made-up activity from the sample data. */
  isSample: boolean;
}

type HomeSquares = Pick<
  HomeSummary,
  "tracks" | "contacts" | "campaigns" | "awaitingApproval" | "listeners"
>;

/** The squares counted over the sample data only, or over real rows only. */
async function countSquares(workspaceId: string, isSample: boolean): Promise<HomeSquares> {
  const database = db();
  const [tracks, contacts, campaigns, awaitingApproval, listeners] = await Promise.all([
    database.$count(
      track,
      and(
        eq(track.workspaceId, workspaceId),
        isNull(track.archivedAt),
        eq(track.isSample, isSample),
      ),
    ),
    database.$count(
      contact,
      and(
        eq(contact.workspaceId, workspaceId),
        isNull(contact.archivedAt),
        eq(contact.isSample, isSample),
      ),
    ),
    database.$count(
      campaign,
      and(
        eq(campaign.workspaceId, workspaceId),
        isNull(campaign.archivedAt),
        eq(campaign.isSample, isSample),
      ),
    ),
    database.$count(
      message,
      and(
        eq(message.workspaceId, workspaceId),
        eq(message.state, "draft"),
        messageInSample(message.campaignRecipientId, isSample),
      ),
    ),
    database.$count(
      listenLink,
      and(
        eq(listenLink.workspaceId, workspaceId),
        gt(listenLink.plays, 0),
        messageInSample(listenLink.campaignRecipientId, isSample),
      ),
    ),
  ]);
  return { tracks, contacts, campaigns, awaitingApproval, listeners };
}

/** The counts on the home page, each scoped to the workspace. */
export async function getHomeSummary(workspaceId: string): Promise<HomeSummary> {
  const database = db();
  const [real, sample, awaitingManual, accounts, writtenMessages, sentMessages, latestCampaign] =
    await Promise.all([
      countSquares(workspaceId, false),
      countSquares(workspaceId, true),
      // Only assisted channels ever reach this state (ADR-0003 §4).
      database.$count(
        message,
        and(
          eq(message.workspaceId, workspaceId),
          eq(message.state, "awaiting_manual"),
          notSampleMessage(message.campaignRecipientId),
        ),
      ),
      database.$count(channelAccount, eq(channelAccount.workspaceId, workspaceId)),
      database.$count(
        message,
        and(
          eq(message.workspaceId, workspaceId),
          isNotNull(message.body),
          notSampleMessage(message.campaignRecipientId),
        ),
      ),
      database.$count(
        message,
        and(
          eq(message.workspaceId, workspaceId),
          isNotNull(message.sentAt),
          notSampleMessage(message.campaignRecipientId),
        ),
      ),
      database
        .select({ id: campaign.id })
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
        .where(
          and(
            eq(message.workspaceId, workspaceId),
            isNull(campaign.archivedAt),
            eq(campaign.isSample, false),
          ),
        )
        .orderBy(desc(message.updatedAt), desc(message.id))
        .limit(1),
    ]);
  const hasOwn = real.tracks + real.contacts + real.campaigns > 0;
  const isSample = !hasOwn && sample.tracks + sample.contacts + sample.campaigns > 0;
  return {
    isSample,
    ...(isSample ? sample : real),
    awaitingManual,
    realTracks: real.tracks,
    realContacts: real.contacts,
    hasWrittenMessage: writtenMessages > 0,
    hasSentMessage: sentMessages > 0,
    latestCampaignId: latestCampaign[0]?.id ?? null,
    hasEmailAccount: accounts > 0,
  };
}

/** The track of a release a listening event happened on. */
const eventTrack = alias(track, "event_track");

function activityType(event: string): HomeActivity["type"] {
  switch (event) {
    case "page_view":
      return "opened";
    case "play_start":
      return "played";
    case "soundcloud_open":
      return "soundcloud";
    default:
      return "feedback";
  }
}

/** The five most recent first-party listening events and replies in a workspace. */
export async function listLatestActivity(workspaceId: string): Promise<HomeActivity[]> {
  const database = db();
  const [listening, feedbackRows, replies] = await Promise.all([
    database
      .select({
        id: listenEvent.id,
        messageId: message.id,
        contactName: contact.name,
        snapshot: campaignRecipient.displayNameSnapshot,
        trackTitle: subjectTitle,
        releaseTrackTitle: eventTrack.title,
        isSample: campaign.isSample,
        event: listenEvent.type,
        happenedAt: listenEvent.createdAt,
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
        message,
        and(
          eq(message.workspaceId, campaignRecipient.workspaceId),
          eq(message.campaignRecipientId, campaignRecipient.id),
          // Listening and feedback belong to the recipient; a follow-up must not repeat them.
          eq(message.kind, "initial"),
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
      .leftJoin(
        contact,
        and(
          eq(contact.workspaceId, campaignRecipient.workspaceId),
          eq(contact.id, campaignRecipient.contactId),
        ),
      )
      .where(
        and(
          eq(listenEvent.workspaceId, workspaceId),
          inArray(listenEvent.type, ["page_view", "play_start", "soundcloud_open"]),
          // One line per visit, not one per track of a release.
          or(ne(listenEvent.type, "play_start"), isFirstPlayOfVisit()),
        ),
      )
      .orderBy(desc(listenEvent.createdAt), desc(listenEvent.id))
      .limit(5),
    database
      .select({
        id: feedback.id,
        messageId: message.id,
        contactName: contact.name,
        snapshot: campaignRecipient.displayNameSnapshot,
        trackTitle: subjectTitle,
        isSample: campaign.isSample,
        happenedAt: feedback.updatedAt,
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
        message,
        and(
          eq(message.workspaceId, campaignRecipient.workspaceId),
          eq(message.campaignRecipientId, campaignRecipient.id),
          // Listening and feedback belong to the recipient; a follow-up must not repeat them.
          eq(message.kind, "initial"),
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
        contact,
        and(
          eq(contact.workspaceId, campaignRecipient.workspaceId),
          eq(contact.id, campaignRecipient.contactId),
        ),
      )
      .where(eq(feedback.workspaceId, workspaceId))
      .orderBy(desc(feedback.updatedAt), desc(feedback.id))
      .limit(5),
    database
      .select({
        id: reply.id,
        messageId: message.id,
        contactName: contact.name,
        snapshot: campaignRecipient.displayNameSnapshot,
        trackTitle: subjectTitle,
        isSample: campaign.isSample,
        happenedAt: reply.receivedAt,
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
      .leftJoin(
        contact,
        and(
          eq(contact.workspaceId, campaignRecipient.workspaceId),
          eq(contact.id, campaignRecipient.contactId),
        ),
      )
      .where(eq(reply.workspaceId, workspaceId))
      .orderBy(desc(reply.receivedAt), desc(reply.id))
      .limit(5),
  ]);
  return [
    ...listening.map((row) => ({
      id: `event-${row.id}`,
      messageId: row.messageId,
      contactName: row.contactName ?? row.snapshot,
      trackTitle: row.trackTitle,
      ...(row.event === "play_start" && row.releaseTrackTitle !== null
        ? { releaseTrackTitle: row.releaseTrackTitle }
        : {}),
      isSample: row.isSample,
      type: activityType(row.event),
      happenedAt: row.happenedAt,
    })),
    ...feedbackRows.map((row) => ({
      id: `feedback-${row.id}`,
      messageId: row.messageId,
      contactName: row.contactName ?? row.snapshot,
      trackTitle: row.trackTitle,
      isSample: row.isSample,
      type: "feedback" as const,
      happenedAt: row.happenedAt,
    })),
    ...replies.map((row) => ({
      id: `reply-${row.id}`,
      messageId: row.messageId,
      contactName: row.contactName ?? row.snapshot,
      trackTitle: row.trackTitle,
      isSample: row.isSample,
      type: "replied" as const,
      happenedAt: row.happenedAt,
    })),
  ]
    .sort((a, b) => b.happenedAt.getTime() - a.happenedAt.getTime())
    .slice(0, 5);
}

export type ReleaseDayReminder =
  | {
      kind: "out_today";
      trackId: string;
      title: string;
      /** The thank-you draft waiting for review; null when there is none to review. */
      thanksCampaignId: string | null;
    }
  | { kind: "set_up"; trackId: string; title: string };

/**
 * Release day on Home (design call 2), on the release date in the artist's
 * zone: a track that turned out ("Your thank-you note is ready to review"),
 * or one whose date is today without release day ("Set up release day?").
 * Neither sends anything.
 */
export async function listReleaseDayReminders(
  workspaceId: string,
  now: Date,
): Promise<ReleaseDayReminder[]> {
  const database = db();
  const [settings] = await database
    .select({ timeZone: workspace.timezone })
    .from(workspace)
    .where(eq(workspace.id, workspaceId));
  const today = localDateIn(now, settings?.timeZone ?? "UTC");
  const rows = await database
    .select({
      trackId: track.id,
      title: track.title,
      releaseDaySetAt: track.releaseDaySetAt,
      releasedAt: track.releasedAt,
    })
    .from(track)
    .where(
      and(
        eq(track.workspaceId, workspaceId),
        isNull(track.archivedAt),
        eq(track.isSample, false),
        eq(track.releaseDate, today),
      ),
    )
    .orderBy(asc(track.title));
  const reminders: ReleaseDayReminder[] = [];
  for (const row of rows) {
    if (row.releaseDaySetAt === null) {
      reminders.push({ kind: "set_up", trackId: row.trackId, title: row.title });
    } else if (row.releasedAt !== null) {
      const thanks = await findThanksCampaign(database, workspaceId, row.trackId);
      reminders.push({
        kind: "out_today",
        trackId: row.trackId,
        title: row.title,
        thanksCampaignId: thanks?.status === "draft" ? thanks.id : null,
      });
    }
  }
  return reminders;
}
