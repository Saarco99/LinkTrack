import "server-only";
import { and, asc, desc, eq, exists, gt, isNull, or, sql, type SQL } from "drizzle-orm";
import { db } from "@/server/db/client";
import {
  campaign,
  campaignRecipient,
  channelAccount,
  contact,
  feedback,
  listenLink,
  message,
  reply,
  track,
  workspace,
} from "@/server/db/schema";
import type { DeliveryChannel } from "@/server/db/schema/contacts";
import type { MessageState } from "@/server/domain/message-state";
import { computeSentStats, type SentStats } from "@/server/domain/sent-stats";

export const SENT_PAGE_SIZE = 50;

export type SentResultFilter = "not_opened" | "played" | "replied" | "needs_attention";

export interface SentFilters {
  page: number;
  state?: MessageState;
  campaignId?: string;
  trackId?: string;
  result?: SentResultFilter;
}

export interface SentMessageRow {
  id: string;
  contactId: string | null;
  contactName: string | null;
  avatarUrl: string | null;
  campaignId: string;
  campaignName: string;
  trackId: string;
  trackTitle: string;
  trackVersion: string | null;
  channel: DeliveryChannel;
  state: MessageState;
  sentAt: Date | null;
  firstViewedAt: Date | null;
  plays: number;
  maxDepthPercent: number;
  completedAt: Date | null;
  downloads: number;
  feedbackRating: number | null;
  feedbackWillPlay: "yes" | "maybe" | "no" | null;
  replyReceivedAt: Date | null;
  replySnippet: string | null;
  errorCode: string | null;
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
}

function messageConditions(
  workspaceId: string,
  filters: Omit<SentFilters, "page">,
): (SQL | undefined)[] {
  const conditions: (SQL | undefined)[] = [eq(message.workspaceId, workspaceId)];
  if (filters.state) conditions.push(eq(message.state, filters.state));
  if (filters.campaignId) conditions.push(eq(campaign.id, filters.campaignId));
  if (filters.trackId) conditions.push(eq(campaign.trackId, filters.trackId));

  const hasReply = exists(
    db()
      .select({ one: sql`1` })
      .from(reply)
      .where(and(eq(reply.workspaceId, message.workspaceId), eq(reply.messageId, message.id))),
  );
  switch (filters.result) {
    case "not_opened":
      conditions.push(
        and(eq(message.state, "sent"), or(isNull(listenLink.id), isNull(listenLink.firstViewedAt))),
      );
      break;
    case "played":
      conditions.push(and(eq(message.state, "sent"), gt(listenLink.plays, 0)));
      break;
    case "replied":
      conditions.push(and(eq(message.state, "sent"), hasReply));
      break;
    case "needs_attention":
      conditions.push(or(eq(message.state, "failed"), eq(message.errorCode, "delivery_unknown")));
      break;
  }
  return conditions;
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
      messageId: reply.messageId,
      source: reply.source,
      receivedAt: reply.receivedAt,
      snippet: reply.snippet,
      rank: sql<number>`row_number() over (
        partition by ${reply.messageId}
        order by ${reply.receivedAt} desc, ${reply.createdAt} desc
      )`.as("rank"),
    })
    .from(reply)
    .where(eq(reply.workspaceId, workspaceId))
    .as("latest_reply");

  const rows = await database
    .select({
      id: message.id,
      contactId: contact.id,
      contactName: sql<
        string | null
      >`coalesce(${contact.name}, ${campaignRecipient.displayNameSnapshot})`,
      avatarUrl: contact.soundcloudAvatarUrl,
      campaignId: campaign.id,
      campaignName: campaign.name,
      trackId: track.id,
      trackTitle: track.title,
      trackVersion: track.version,
      channel: campaignRecipient.channel,
      state: message.state,
      sentAt: message.sentAt,
      firstViewedAt: listenLink.firstViewedAt,
      plays: sql<number>`coalesce(${listenLink.plays}, 0)`,
      maxDepthPercent: sql<number>`coalesce(${listenLink.maxDepthPercent}, 0)`,
      completedAt: listenLink.completedAt,
      downloads: sql<number>`coalesce(${listenLink.downloads}, 0)`,
      feedbackRating: feedback.rating,
      feedbackWillPlay: feedback.willPlay,
      replyReceivedAt: latestReply.receivedAt,
      replySnippet: latestReply.snippet,
      errorCode: message.errorCode,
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
    .leftJoin(latestReply, and(eq(latestReply.messageId, message.id), eq(latestReply.rank, 1)))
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

export async function getSentStats(
  workspaceId: string,
  now: Date = new Date(),
): Promise<SentStats> {
  const database = db();
  const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
  const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
  const dayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const replied = exists(
    database
      .select({ one: sql`1` })
      .from(reply)
      .where(and(eq(reply.workspaceId, message.workspaceId), eq(reply.messageId, message.id))),
  );
  const [outcomes] = await database
    .select({
      sentTotal: sql<number>`count(*) filter (where ${message.state} = 'sent')::int`,
      sentLast7Days: sql<number>`count(*) filter (
        where ${message.state} = 'sent' and ${message.sentAt} >= ${sevenDaysAgo}
      )::int`,
      sentLast30Days: sql<number>`count(*) filter (
        where ${message.state} = 'sent' and ${message.sentAt} >= ${thirtyDaysAgo}
      )::int`,
      opened: sql<number>`count(*) filter (
        where ${message.state} = 'sent' and ${listenLink.firstViewedAt} is not null
      )::int`,
      played: sql<number>`count(*) filter (
        where ${message.state} = 'sent' and ${listenLink.plays} > 0
      )::int`,
      completed: sql<number>`count(*) filter (
        where ${message.state} = 'sent' and ${listenLink.completedAt} is not null
      )::int`,
      feedbackCount: sql<number>`count(*) filter (
        where ${message.state} = 'sent' and ${feedback.id} is not null
      )::int`,
      repliedCount: sql<number>`count(*) filter (where ${message.state} = 'sent' and ${replied})::int`,
    })
    .from(message)
    .innerJoin(
      campaignRecipient,
      and(
        eq(campaignRecipient.workspaceId, message.workspaceId),
        eq(campaignRecipient.id, message.campaignRecipientId),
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
    .where(eq(message.workspaceId, workspaceId));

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

  return computeSentStats({
    sentLast7Days: outcomes?.sentLast7Days ?? 0,
    sentLast30Days: outcomes?.sentLast30Days ?? 0,
    sentTotal: outcomes?.sentTotal ?? 0,
    opened: outcomes?.opened ?? 0,
    played: outcomes?.played ?? 0,
    completed: outcomes?.completed ?? 0,
    feedback: outcomes?.feedbackCount ?? 0,
    replied: outcomes?.repliedCount ?? 0,
    accounts,
  });
}

export async function getSentFilterOptions(workspaceId: string): Promise<SentFilterOptions> {
  const database = db();
  const [campaigns, tracks] = await Promise.all([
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
  ]);
  return { campaigns, tracks };
}
