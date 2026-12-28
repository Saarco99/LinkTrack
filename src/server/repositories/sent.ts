import "server-only";
import { and, asc, desc, eq, exists, gt, isNotNull, isNull, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "@/server/db/client";
import {
  campaign,
  campaignRecipient,
  channelAccount,
  contact,
  feedback,
  listenLink,
  message,
  release,
  reply,
  track,
  workspace,
} from "@/server/db/schema";
import type { DeliveryChannel } from "@/server/db/schema/contacts";
import type { BounceReason } from "@/server/domain/bounces";
import type { MessageState } from "@/server/domain/message-state";
import { emailsLeftToday, type SentTileCounts } from "@/server/domain/sent-tiles";
import { releaseOfCampaign, subjectTitle, trackOfCampaign } from "./campaign-subject";

export const SENT_PAGE_SIZE = 50;

const otherMessage = alias(message, "other_message");

/**
 * Listening, feedback and replies are outcomes of the campaign recipient, who
 * can have an initial message and a follow-up. A reply to either one counts.
 */
function recipientReplied(): SQL {
  return exists(
    db()
      .select({ one: sql`1` })
      .from(reply)
      .innerJoin(
        otherMessage,
        and(eq(otherMessage.workspaceId, reply.workspaceId), eq(otherMessage.id, reply.messageId)),
      )
      .where(
        and(
          eq(reply.workspaceId, campaignRecipient.workspaceId),
          eq(otherMessage.campaignRecipientId, campaignRecipient.id),
        ),
      ),
  );
}

/** The recipient's most recent sent message, so outcome filters list each recipient once. */
function latestSentMessage(): SQL | undefined {
  return and(
    eq(message.state, "sent"),
    sql`not ${exists(
      db()
        .select({ one: sql`1` })
        .from(otherMessage)
        .where(
          and(
            eq(otherMessage.workspaceId, message.workspaceId),
            eq(otherMessage.campaignRecipientId, message.campaignRecipientId),
            eq(otherMessage.state, "sent"),
            sql`(${otherMessage.sentAt}, ${otherMessage.id}) > (${message.sentAt}, ${message.id})`,
          ),
        ),
    )}`,
  );
}

export type SentResultFilter = "not_opened" | "played" | "replied" | "needs_attention" | "bounced";

export interface SentFilters {
  page: number;
  state?: MessageState;
  campaignId?: string;
  /** Campaigns of this one track. Its plays inside a release are on the campaign's report. */
  trackId?: string;
  releaseId?: string;
  result?: SentResultFilter;
}

export interface SentMessageRow {
  id: string;
  /** The campaign recipient: a first message and its follow-up share one. */
  recipientId: string;
  contactId: string | null;
  contactName: string | null;
  avatarUrl: string | null;
  campaignId: string;
  campaignName: string;
  /** Null when the campaign sends a release. */
  trackId: string | null;
  releaseId: string | null;
  /** The track's title, or the release's. */
  trackTitle: string;
  trackVersion: string | null;
  channel: DeliveryChannel;
  state: MessageState;
  sentAt: Date | null;
  firstViewedAt: Date | null;
  /** First press on the SoundCloud link: an open, never a play. */
  soundcloudOpenedAt: Date | null;
  plays: number;
  maxDepthPercent: number;
  completedAt: Date | null;
  downloads: number;
  feedbackRating: number | null;
  feedbackWillPlay: "yes" | "maybe" | "no" | null;
  /** What they wrote in the feedback form. */
  comment: string | null;
  replyReceivedAt: Date | null;
  replySnippet: string | null;
  errorCode: string | null;
  /** The email came back undelivered, and why; tracked apart from the state. */
  bounceReason: BounceReason | null;
  /** Part of the fictional sample data: it never really went out. */
  isSample: boolean;
}

export interface SentPage {
  rows: SentMessageRow[];
  total: number;
  page: number;
  pageCount: number;
  hasPending: boolean;
}

export interface SentFilterOptions {
  campaigns: { id: string; name: string }[];
  tracks: { id: string; title: string }[];
  releases: { id: string; title: string }[];
}

function messageConditions(
  workspaceId: string,
  filters: Omit<SentFilters, "page">,
): (SQL | undefined)[] {
  const conditions: (SQL | undefined)[] = [eq(message.workspaceId, workspaceId)];
  if (filters.state) conditions.push(eq(message.state, filters.state));
  if (filters.campaignId) conditions.push(eq(campaign.id, filters.campaignId));
  if (filters.trackId) conditions.push(eq(campaign.trackId, filters.trackId));
  if (filters.releaseId) conditions.push(eq(campaign.releaseId, filters.releaseId));

  switch (filters.result) {
    case "not_opened":
      conditions.push(
        and(latestSentMessage(), or(isNull(listenLink.id), isNull(listenLink.firstViewedAt))),
      );
      break;
    case "played":
      conditions.push(and(latestSentMessage(), gt(listenLink.plays, 0)));
      break;
    case "replied":
      conditions.push(and(latestSentMessage(), recipientReplied()));
      break;
    case "needs_attention":
      conditions.push(
        or(
          eq(message.state, "failed"),
          eq(message.errorCode, "delivery_unknown"),
          isNotNull(message.bouncedAt),
        ),
      );
      break;
    case "bounced":
      conditions.push(isNotNull(message.bouncedAt));
      break;
  }
  return conditions;
}

/** Whether there is any message at all: an empty page without one is a first visit. */
export async function hasMessages(workspaceId: string): Promise<boolean> {
  const [row] = await db()
    .select({ id: message.id })
    .from(message)
    .where(eq(message.workspaceId, workspaceId))
    .limit(1);
  return row !== undefined;
}

/** Sent messages and their first-party outcomes, always scoped to one workspace. */
export async function listSentMessages(
  workspaceId: string,
  filters: SentFilters,
): Promise<SentPage> {
  const database = db();
  const conditions = messageConditions(workspaceId, filters);
  const base = database
    .select({ id: message.id })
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
    .leftJoin(
      listenLink,
      and(
        eq(listenLink.workspaceId, campaignRecipient.workspaceId),
        eq(listenLink.campaignRecipientId, campaignRecipient.id),
      ),
    )
    .where(and(...conditions));
  const [totalRow] = await database
    .select({ total: sql<number>`count(*)::int` })
    .from(base.as("sent_count"));
  const total = totalRow?.total ?? 0;
  const pageCount = Math.ceil(total / SENT_PAGE_SIZE);
  const page = pageCount === 0 ? 1 : Math.min(filters.page, pageCount);

  const latestReply = database
    .select({
      campaignRecipientId: otherMessage.campaignRecipientId,
      receivedAt: reply.receivedAt,
      snippet: reply.snippet,
      rank: sql<number>`row_number() over (
        partition by ${otherMessage.campaignRecipientId}
        order by ${reply.receivedAt} desc, ${reply.createdAt} desc
      )`.as("rank"),
    })
    .from(reply)
    .innerJoin(
      otherMessage,
      and(eq(otherMessage.workspaceId, reply.workspaceId), eq(otherMessage.id, reply.messageId)),
    )
    .where(eq(reply.workspaceId, workspaceId))
    .as("latest_reply");

  const rows = await database
    .select({
      id: message.id,
      recipientId: campaignRecipient.id,
      contactId: contact.id,
      contactName: sql<
        string | null
      >`coalesce(${contact.name}, ${campaignRecipient.displayNameSnapshot})`,
      avatarUrl: contact.soundcloudAvatarUrl,
      campaignId: campaign.id,
      campaignName: campaign.name,
      trackId: campaign.trackId,
      releaseId: campaign.releaseId,
      trackTitle: subjectTitle,
      trackVersion: track.version,
      channel: campaignRecipient.channel,
      state: message.state,
      sentAt: message.sentAt,
      firstViewedAt: listenLink.firstViewedAt,
      soundcloudOpenedAt: listenLink.soundcloudOpenedAt,
      plays: sql<number>`coalesce(${listenLink.plays}, 0)`,
      maxDepthPercent: sql<number>`coalesce(${listenLink.maxDepthPercent}, 0)`,
      completedAt: listenLink.completedAt,
      downloads: sql<number>`coalesce(${listenLink.downloads}, 0)`,
      feedbackRating: feedback.rating,
      feedbackWillPlay: feedback.willPlay,
      comment: feedback.comment,
      replyReceivedAt: latestReply.receivedAt,
      replySnippet: latestReply.snippet,
      errorCode: message.errorCode,
      bounceReason: message.bounceReason,
      isSample: campaign.isSample,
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
        eq(feedback.workspaceId, campaignRecipient.workspaceId),
        eq(feedback.listenLinkId, listenLink.id),
      ),
    )
    .leftJoin(
      latestReply,
      and(eq(latestReply.campaignRecipientId, campaignRecipient.id), eq(latestReply.rank, 1)),
    )
    .where(and(...conditions))
    .orderBy(
      desc(sql`coalesce(${message.sentAt}, ${message.updatedAt}, ${message.createdAt})`),
      desc(message.id),
    )
    .limit(SENT_PAGE_SIZE)
    .offset((page - 1) * SENT_PAGE_SIZE);

  const [pendingRow] = await database
    .select({
      found: sql<boolean>`exists (
        select 1 from ${message}
        where ${message.workspaceId} = ${workspaceId}
          and ${message.state} in ('approved', 'queued', 'sending')
      )`,
    })
    .from(workspace)
    .where(eq(workspace.id, workspaceId));

  return {
    rows,
    total,
    page,
    pageCount,
    hasPending: pendingRow?.found ?? false,
  };
}

/**
 * Whether the squares show the sample data: only when the chosen campaign or
 * track (or the whole workspace) has sample messages and no real one. A state
 * or result filter does not matter, or "Failed" would fall back to sample
 * numbers for an artist without a failed message.
 */
async function showsSampleNumbers(
  workspaceId: string,
  { campaignId, trackId, releaseId }: Pick<SentFilters, "campaignId" | "trackId" | "releaseId">,
): Promise<boolean> {
  const kinds = await db()
    .selectDistinct({ isSample: campaign.isSample })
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
        campaignId ? eq(campaign.id, campaignId) : undefined,
        trackId ? eq(campaign.trackId, trackId) : undefined,
        releaseId ? eq(campaign.releaseId, releaseId) : undefined,
      ),
    );
  return kinds.length === 1 && kinds[0]?.isSample === true;
}

export interface SentTileNumbers extends SentTileCounts {
  /** Counted over the sample data, and labelled so; never added to real numbers. */
  isSample: boolean;
}

/**
 * The Sent page's squares, counted over the same messages the list shows for
 * these filters, except that sample messages never count next to real ones. Send volume counts messages; outcomes count recipients,
 * because a follow-up shares the listen link, feedback and replies of its
 * recipient. Only the email cap ignores the filters: it belongs to the accounts.
 */
export async function getSentTileCounts(
  workspaceId: string,
  filters: Omit<SentFilters, "page">,
  now: Date = new Date(),
): Promise<SentTileNumbers> {
  const database = db();
  const isSample = await showsSampleNumbers(workspaceId, filters);
  const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
  const dayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const recipientsWhere = (condition: SQL) =>
    sql<number>`count(distinct ${campaignRecipient.id}) filter (
      where ${message.state} = 'sent' and ${condition}
    )::int`;
  const sentMessagesWhere = (condition: SQL) =>
    sql<number>`count(distinct ${message.id}) filter (
      where ${message.state} = 'sent' and ${condition}
    )::int`;
  const [outcomes] = await database
    .select({
      sentMessages: sentMessagesWhere(sql`true`),
      sentLast7Days: sentMessagesWhere(sql`${message.sentAt} >= ${sevenDaysAgo}`),
      sentLast30Days: sentMessagesWhere(sql`${message.sentAt} >= ${thirtyDaysAgo}`),
      sentRecipients: recipientsWhere(sql`true`),
      opened: recipientsWhere(sql`${listenLink.firstViewedAt} is not null`),
      wentToSoundCloud: recipientsWhere(sql`${listenLink.soundcloudOpenedAt} is not null`),
      played: recipientsWhere(sql`${listenLink.plays} > 0`),
      completed: recipientsWhere(sql`${listenLink.completedAt} is not null`),
      downloaded: recipientsWhere(sql`${listenLink.downloads} > 0`),
      feedbackCount: recipientsWhere(sql`${feedback.id} is not null`),
      willPlay: recipientsWhere(sql`${feedback.willPlay} = 'yes'`),
      repliedCount: recipientsWhere(recipientReplied()),
      needsAttention: sql<number>`count(distinct ${message.id}) filter (
        where ${message.state} = 'failed' or ${message.errorCode} = 'delivery_unknown'
          or ${message.bouncedAt} is not null
      )::int`,
      bounced: sql<number>`count(distinct ${message.id}) filter (
        where ${message.bouncedAt} is not null
      )::int`,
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
        eq(feedback.workspaceId, campaignRecipient.workspaceId),
        eq(feedback.listenLinkId, listenLink.id),
      ),
    )
    .where(and(...messageConditions(workspaceId, filters), eq(campaign.isSample, isSample)));

  const accounts = await database
    .select({
      dailyCap: channelAccount.dailyCap,
      usedInWindow: sql<number>`count(${message.id})::int`,
    })
    .from(channelAccount)
    .leftJoin(
      message,
      and(
        eq(message.workspaceId, channelAccount.workspaceId),
        eq(message.channelAccountId, channelAccount.id),
        or(gt(message.sentAt, dayAgo), eq(message.state, "sending")),
      ),
    )
    .where(and(eq(channelAccount.workspaceId, workspaceId), eq(channelAccount.status, "active")))
    .groupBy(channelAccount.id, channelAccount.dailyCap);

  return {
    isSample,
    sentMessages: outcomes?.sentMessages ?? 0,
    sentLast7Days: outcomes?.sentLast7Days ?? 0,
    sentLast30Days: outcomes?.sentLast30Days ?? 0,
    sentRecipients: outcomes?.sentRecipients ?? 0,
    opened: outcomes?.opened ?? 0,
    wentToSoundCloud: outcomes?.wentToSoundCloud ?? 0,
    played: outcomes?.played ?? 0,
    completed: outcomes?.completed ?? 0,
    downloaded: outcomes?.downloaded ?? 0,
    feedback: outcomes?.feedbackCount ?? 0,
    willPlay: outcomes?.willPlay ?? 0,
    replied: outcomes?.repliedCount ?? 0,
    needsAttention: outcomes?.needsAttention ?? 0,
    bounced: outcomes?.bounced ?? 0,
    emailsLeftToday: emailsLeftToday(accounts),
  };
}

/**
 * The campaign whose messages were approved last, for the Sent page's
 * shortcut. Real campaigns come before the fictional sample one. Null when
 * nothing was ever approved.
 */
export async function getLastStartedCampaign(
  workspaceId: string,
): Promise<{ id: string; name: string } | null> {
  const [row] = await db()
    .select({ id: campaign.id, name: campaign.name })
    .from(campaign)
    .innerJoin(
      campaignRecipient,
      and(
        eq(campaignRecipient.workspaceId, campaign.workspaceId),
        eq(campaignRecipient.campaignId, campaign.id),
      ),
    )
    .innerJoin(
      message,
      and(
        eq(message.workspaceId, campaignRecipient.workspaceId),
        eq(message.campaignRecipientId, campaignRecipient.id),
      ),
    )
    .where(and(eq(campaign.workspaceId, workspaceId), isNotNull(message.approvedAt)))
    .groupBy(campaign.id, campaign.name, campaign.isSample)
    .orderBy(asc(campaign.isSample), desc(sql`max(${message.approvedAt})`), asc(campaign.id))
    .limit(1);
  return row ?? null;
}

export async function getSentFilterOptions(workspaceId: string): Promise<SentFilterOptions> {
  const database = db();
  const [campaigns, tracks, releases] = await Promise.all([
    database
      .selectDistinct({ id: campaign.id, name: campaign.name })
      .from(campaign)
      .innerJoin(
        campaignRecipient,
        and(
          eq(campaignRecipient.workspaceId, campaign.workspaceId),
          eq(campaignRecipient.campaignId, campaign.id),
        ),
      )
      .innerJoin(
        message,
        and(
          eq(message.workspaceId, campaignRecipient.workspaceId),
          eq(message.campaignRecipientId, campaignRecipient.id),
        ),
      )
      .where(eq(campaign.workspaceId, workspaceId))
      .orderBy(asc(campaign.name)),
    database
      .selectDistinct({ id: track.id, title: track.title })
      .from(track)
      .innerJoin(
        campaign,
        and(eq(campaign.workspaceId, track.workspaceId), eq(campaign.trackId, track.id)),
      )
      .innerJoin(
        campaignRecipient,
        and(
          eq(campaignRecipient.workspaceId, campaign.workspaceId),
          eq(campaignRecipient.campaignId, campaign.id),
        ),
      )
      .innerJoin(
        message,
        and(
          eq(message.workspaceId, campaignRecipient.workspaceId),
          eq(message.campaignRecipientId, campaignRecipient.id),
        ),
      )
      .where(eq(track.workspaceId, workspaceId))
      .orderBy(asc(track.title)),
    database
      .selectDistinct({ id: release.id, title: release.title })
      .from(release)
      .innerJoin(
        campaign,
        and(eq(campaign.workspaceId, release.workspaceId), eq(campaign.releaseId, release.id)),
      )
      .innerJoin(
        campaignRecipient,
        and(
          eq(campaignRecipient.workspaceId, campaign.workspaceId),
          eq(campaignRecipient.campaignId, campaign.id),
        ),
      )
      .innerJoin(
        message,
        and(
          eq(message.workspaceId, campaignRecipient.workspaceId),
          eq(message.campaignRecipientId, campaignRecipient.id),
        ),
      )
      .where(eq(release.workspaceId, workspaceId))
      .orderBy(asc(release.title)),
  ]);
  return { campaigns, tracks, releases };
}
