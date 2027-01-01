import "server-only";
import { createHash } from "node:crypto";
import {
  and,
  asc,
  count,
  countDistinct,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  max,
  ne,
  or,
  type SQL,
} from "drizzle-orm";
import { alias, type AnyPgColumn } from "drizzle-orm/pg-core";
import { db } from "@/server/db/client";
import { ASSISTED_CHANNELS, type AssistedChannel } from "@/server/domain/assisted-queue";
import { countAssistedByChannel } from "./assisted-queue";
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
import type { HomeRange, HomeSquareKey } from "@/server/domain/home-squares";
import { OPEN_EVENTS } from "@/server/domain/listening/beacon";
import { localDateIn } from "@/server/domain/release-day";
import { isFirstPlayOfVisit } from "./first-play";
import { findThanksCampaign } from "./release-day";
import { messageInSample, notSampleMessage } from "./sample-data";
import { releaseOfCampaign, subjectTitle, trackOfCampaign } from "./campaign-subject";
import { trackIsReady } from "./releases";
import { latestAt } from "./sent";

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
  /** Approved SoundCloud, Trackstack, Instagram and WhatsApp messages the artist still has to send by hand. */
  awaitingManual: number;
  /** The channels they wait on, in the usual order. */
  awaitingChannels: AssistedChannel[];
  /**
   * The getting-started steps always leave sample data out: a sample track or
   * a sample message does not mean the artist did that step.
   */
  realTracks: number;
  /** Those of them that people can listen to (see `trackIsReady`). */
  readyTracks: number;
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

type CurrentCounts = Pick<HomeSummary, "tracks" | "contacts" | "campaigns" | "awaitingApproval">;

/** What there is right now, counted over the sample data only, or over real rows only. */
async function countCurrent(workspaceId: string, isSample: boolean): Promise<CurrentCounts> {
  const database = db();
  const [tracks, contacts, campaigns, awaitingApproval] = await Promise.all([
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
  ]);
  return { tracks, contacts, campaigns, awaitingApproval };
}

export type ActivitySquareKey = Exclude<HomeSquareKey, "tracks" | "contacts" | "awaiting">;

/**
 * One activity square over the sample data only, or over real rows only.
 * Sent counts messages; the others count recipients once, as on the Sent page.
 *
 * All time reads the totals on each link, which outlive single events; dates
 * read the events themselves, because the totals only say when it was first.
 */
export async function countActivity(
  workspaceId: string,
  key: ActivitySquareKey,
  { from, before }: HomeRange,
  isSample: boolean,
): Promise<number> {
  const database = db();
  const within = (moment: AnyPgColumn) =>
    and(from ? gte(moment, from) : undefined, before ? lt(moment, before) : undefined);
  const ofLink = messageInSample(listenLink.campaignRecipientId, isSample);
  const allTime = from === null && before === null;

  const linksWhere = (total: SQL | undefined) =>
    database.$count(listenLink, and(eq(listenLink.workspaceId, workspaceId), total, ofLink));
  const linksWithEvent = async (types: (typeof listenEvent.$inferSelect)["type"][]) => {
    const [row] = await database
      .select({ count: countDistinct(listenSession.listenLinkId) })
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
      .where(
        and(
          eq(listenEvent.workspaceId, workspaceId),
          inArray(listenEvent.type, types),
          within(listenEvent.createdAt),
          ofLink,
        ),
      );
    return row?.count ?? 0;
  };

  switch (key) {
    case "sent":
      return database.$count(
        message,
        and(
          eq(message.workspaceId, workspaceId),
          eq(message.state, "sent"),
          within(message.sentAt),
          messageInSample(message.campaignRecipientId, isSample),
        ),
      );
    case "opened":
      return allTime
        ? linksWhere(isNotNull(listenLink.firstViewedAt))
        : linksWithEvent([...OPEN_EVENTS]);
    case "played":
      return allTime ? linksWhere(gt(listenLink.plays, 0)) : linksWithEvent(["play_start"]);
    case "downloaded":
      return allTime ? linksWhere(gt(listenLink.downloads, 0)) : linksWithEvent(["download"]);
    case "feedback": {
      const [row] = await database
        .select({ count: count() })
        .from(feedback)
        .innerJoin(
          listenLink,
          and(
            eq(listenLink.workspaceId, feedback.workspaceId),
            eq(listenLink.id, feedback.listenLinkId),
          ),
        )
        .where(and(eq(feedback.workspaceId, workspaceId), within(feedback.createdAt), ofLink));
      return row?.count ?? 0;
    }
    case "replied": {
      const [row] = await database
        .select({ count: countDistinct(message.campaignRecipientId) })
        .from(reply)
        .innerJoin(
          message,
          and(eq(message.workspaceId, reply.workspaceId), eq(message.id, reply.messageId)),
        )
        .where(
          and(
            eq(reply.workspaceId, workspaceId),
            within(reply.receivedAt),
            messageInSample(message.campaignRecipientId, isSample),
          ),
        );
      return row?.count ?? 0;
    }
  }
}

/** The counts on the home page, each scoped to the workspace. */
export async function getHomeSummary(workspaceId: string): Promise<HomeSummary> {
  const database = db();
  const [
    real,
    sample,
    readyTracks,
    byHand,
    accounts,
    writtenMessages,
    sentMessages,
    latestCampaign,
  ] = await Promise.all([
    countCurrent(workspaceId, false),
    countCurrent(workspaceId, true),
    database.$count(
      track,
      and(
        eq(track.workspaceId, workspaceId),
        isNull(track.archivedAt),
        eq(track.isSample, false),
        trackIsReady,
      ),
    ),
    countAssistedByChannel(workspaceId),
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
    awaitingManual: [...byHand.values()].reduce((sum, count) => sum + count, 0),
    awaitingChannels: ASSISTED_CHANNELS.filter((channel) => byHand.has(channel)),
    realTracks: real.tracks,
    readyTracks,
    realContacts: real.contacts,
    hasWrittenMessage: writtenMessages > 0,
    hasSentMessage: sentMessages > 0,
    latestCampaignId: latestCampaign[0]?.id ?? null,
    hasEmailAccount: accounts > 0,
  };
}

/** Everything but how far somebody is in a track, which Home does not show. */
const SHOWN_EVENTS: (typeof listenEvent.$inferSelect)["type"][] = [
  ...OPEN_EVENTS,
  "play_start",
  "feedback",
  "download",
];

/**
 * Changes when something on Home does: somebody listened or answered, a
 * message was written or went out, or the next day began. For the question
 * that an open page asks again and again, so it reads the newest row of each
 * and counts nothing.
 */
export async function getHomeState(
  workspaceId: string,
  timeZone: string,
  now: Date,
): Promise<string> {
  const database = db();
  const [[event], [answer], [written]] = await Promise.all([
    database
      .select({ id: listenEvent.id })
      .from(listenEvent)
      .where(and(eq(listenEvent.workspaceId, workspaceId), inArray(listenEvent.type, SHOWN_EVENTS)))
      .orderBy(desc(listenEvent.createdAt), desc(listenEvent.id))
      .limit(1),
    database
      .select({ at: max(reply.createdAt) })
      .from(reply)
      .where(eq(reply.workspaceId, workspaceId)),
    database
      .select({ id: message.id, at: latestAt })
      .from(message)
      .where(eq(message.workspaceId, workspaceId))
      .orderBy(desc(latestAt), desc(message.id))
      .limit(1),
  ]);
  const newest = [event?.id, answer?.at, written?.id, written?.at, localDateIn(now, timeZone)];
  // The page only compares it. The numbers of events would tell how many there are in all.
  return createHash("sha256").update(JSON.stringify(newest)).digest("base64url").slice(0, 16);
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
