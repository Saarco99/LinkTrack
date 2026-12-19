import "server-only";
import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/server/db/client";
import {
  campaign,
  campaignRecipient,
  contact,
  listenLink,
  message,
  messageTransition,
  track,
} from "@/server/db/schema";
import {
  canRunAgain,
  planCampaignRerun,
  rerunCampaignName,
  type RerunSkipCounts,
  type RerunSourceRecipient,
} from "@/server/domain/campaign-rerun";
import { creationRecord, deliveryModeOf } from "@/server/domain/message-state";
import { resetMessageText } from "@/server/repositories/campaigns";
import type { Executor } from "@/server/repositories/messages";
import { findNotContactable } from "./suppression";

/*
 * "Run again" (maintainer request, 2026-12-17). The copy is a plain draft
 * campaign: its messages are drafts that the artist reviews and approves one
 * more time, so nothing leaves without explicit approval (CLAUDE.md §2.1).
 * Each recipient gets a new listening link; no token, play count or event is
 * carried over.
 */

export interface RerunPreview {
  /** Recipients that the copy would have. */
  carried: number;
  /** Of those, the contacts who already got this track from the original. */
  alreadyReceived: number;
  skipped: RerunSkipCounts;
}

export type RunAgainResult =
  | { ok: true; id: string; copied: number; skipped: RerunSkipCounts }
  | { ok: false; error: "not_found" | "not_sent" | "track_archived" | "nobody_left" };

interface SourceRecipient extends RerunSourceRecipient {
  name: string | null;
  subject: string | null;
  body: string | null;
  allowDownload: boolean | null;
  playLimit: number | null;
}

async function loadSource(executor: Executor, workspaceId: string, campaignId: string) {
  const [source] = await executor
    .select({
      name: campaign.name,
      trackId: campaign.trackId,
      trackArchivedAt: track.archivedAt,
      channelAccountId: campaign.channelAccountId,
      subjectTemplate: campaign.subjectTemplate,
      bodyTemplate: campaign.bodyTemplate,
      linkExpiryDays: campaign.linkExpiryDays,
      allowDownload: campaign.allowDownload,
      feedbackBeforeDownload: campaign.feedbackBeforeDownload,
      playLimit: campaign.playLimit,
      deliverInMorning: campaign.deliverInMorning,
    })
    .from(campaign)
    .innerJoin(
      track,
      and(eq(track.workspaceId, campaign.workspaceId), eq(track.id, campaign.trackId)),
    )
    .where(
      and(
        eq(campaign.workspaceId, workspaceId),
        eq(campaign.id, campaignId),
        isNull(campaign.archivedAt),
      ),
    );
  if (!source) return null;

  const rows = await executor
    .select({
      recipientId: campaignRecipient.id,
      contactId: campaignRecipient.contactId,
      channel: campaignRecipient.channel,
      state: message.state,
      subject: message.subject,
      body: message.body,
      name: contact.name,
      contactArchivedAt: contact.archivedAt,
      doNotContact: contact.doNotContact,
      email: contact.email,
      emailBouncedAt: contact.emailBouncedAt,
      soundcloudUrl: contact.soundcloudUrl,
      trackstackInboxUrl: contact.trackstackInboxUrl,
      linkAllowDownload: listenLink.allowDownload,
      linkPlayLimit: listenLink.playLimit,
    })
    .from(campaignRecipient)
    .innerJoin(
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
    .where(
      and(
        eq(campaignRecipient.workspaceId, workspaceId),
        eq(campaignRecipient.campaignId, campaignId),
      ),
    )
    .orderBy(campaignRecipient.createdAt, campaignRecipient.id);

  // An opt-out recorded on any channel since the original keeps the contact out.
  const notContactable = await findNotContactable(
    workspaceId,
    rows.flatMap((row) => (row.contactId ? [row.contactId] : [])),
    { tx: executor },
  );
  const recipients: SourceRecipient[] = rows.map((row) => {
    const addresses = {
      email: row.email,
      soundcloud: row.soundcloudUrl,
      trackstack: row.trackstackInboxUrl,
    };
    return {
      recipientId: row.recipientId,
      contactId: row.contactId,
      channel: row.channel,
      state: row.state,
      name: row.name,
      subject: row.subject,
      body: row.body,
      allowDownload: row.linkAllowDownload,
      playLimit: row.linkPlayLimit,
      contact:
        row.contactId === null || row.name === null
          ? null
          : {
              archived: row.contactArchivedAt !== null,
              doNotContact: row.doNotContact ?? false,
              optedOut: notContactable.get(row.contactId) === "opted_out",
              address: addresses[row.channel],
              addressBounced: row.emailBouncedAt !== null,
            },
    };
  });
  return { source, recipients };
}

/** What "Run again" would do, for the confirmation; null when it is not offered. */
export async function previewCampaignRerun(
  workspaceId: string,
  campaignId: string,
): Promise<RerunPreview | null> {
  const loaded = await loadSource(db(), workspaceId, campaignId);
  if (!loaded || loaded.source.trackArchivedAt !== null) return null;
  if (!canRunAgain(loaded.recipients.map((recipient) => recipient.state))) return null;
  const plan = planCampaignRerun(loaded.recipients);
  return {
    carried: plan.carried.length,
    alreadyReceived: plan.alreadyReceived,
    skipped: plan.skipped,
  };
}

/**
 * Makes a new draft campaign from a sent one: the same track, mail account,
 * message, link settings and recipients on the same channels. Each message
 * keeps the text the original had (a personal text stays personal) and is a
 * draft again. `formatName` words the copy's name in the artist's language.
 */
export async function runCampaignAgain(
  workspaceId: string,
  campaignId: string,
  options: { actorUserId: string; formatName: (name: string) => string },
): Promise<RunAgainResult> {
  const reRender: string[] = [];
  const result = await db().transaction(async (tx): Promise<RunAgainResult> => {
    const loaded = await loadSource(tx, workspaceId, campaignId);
    if (!loaded) return { ok: false, error: "not_found" };
    const { source, recipients } = loaded;
    if (!canRunAgain(recipients.map((recipient) => recipient.state))) {
      return { ok: false, error: "not_sent" };
    }
    if (source.trackArchivedAt !== null) return { ok: false, error: "track_archived" };
    const plan = planCampaignRerun(recipients);
    if (plan.carried.length === 0) return { ok: false, error: "nobody_left" };

    const [created] = await tx
      .insert(campaign)
      .values({
        workspaceId,
        trackId: source.trackId,
        name: rerunCampaignName(source.name, options.formatName),
        channelAccountId: source.channelAccountId,
        subjectTemplate: source.subjectTemplate,
        bodyTemplate: source.bodyTemplate,
        linkExpiryDays: source.linkExpiryDays,
        allowDownload: source.allowDownload,
        feedbackBeforeDownload: source.feedbackBeforeDownload,
        playLimit: source.playLimit,
        deliverInMorning: source.deliverInMorning,
        createdBy: options.actorUserId,
      })
      .returning({ id: campaign.id });
    if (!created) throw new Error("campaign insert returned no row");

    const byId = new Map(recipients.map((recipient) => [recipient.recipientId, recipient]));
    for (const carried of plan.carried) {
      const original = byId.get(carried.recipientId);
      if (!original) continue;
      const [recipient] = await tx
        .insert(campaignRecipient)
        .values({
          workspaceId,
          campaignId: created.id,
          contactId: carried.contactId,
          channel: carried.channel,
          displayNameSnapshot: original.name,
        })
        .returning({ id: campaignRecipient.id });
      if (!recipient) throw new Error("recipient insert returned no row");
      // A new link with the original's access settings; its token is issued
      // only on delivery, and its counters start at zero.
      await tx.insert(listenLink).values({
        workspaceId,
        campaignRecipientId: recipient.id,
        allowDownload: original.allowDownload ?? source.allowDownload,
        playLimit: original.allowDownload === null ? source.playLimit : original.playLimit,
      });
      // Stored bodies hold the {{listen_link}} placeholder, never a token.
      const [draft] = await tx
        .insert(message)
        .values({
          workspaceId,
          campaignRecipientId: recipient.id,
          channelAccountId:
            deliveryModeOf(carried.channel) === "automatic" ? source.channelAccountId : null,
          toAddress: carried.address,
          subject: original.body === null ? null : original.subject,
          body: original.body,
        })
        .returning({ id: message.id });
      if (!draft) throw new Error("message insert returned no row");
      const record = creationRecord("user");
      await tx.insert(messageTransition).values({
        workspaceId,
        messageId: draft.id,
        fromState: record.fromState,
        toState: record.toState,
        actorKind: record.actorKind,
        actorUserId: options.actorUserId,
        reason: record.reason,
      });
      if (original.body === null) reRender.push(draft.id);
    }
    return { ok: true, id: created.id, copied: plan.carried.length, skipped: plan.skipped };
  });
  // A draft the original never had text for gets the shared message, as a
  // new recipient would.
  if (result.ok) for (const messageId of reRender) await resetMessageText(workspaceId, messageId);
  return result;
}
