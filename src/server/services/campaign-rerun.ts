import "server-only";
import { and, eq, isNull, sql } from "drizzle-orm";
import { db } from "@/server/db/client";
import {
  campaign,
  campaignRecipient,
  contact,
  listenLink,
  message,
  messageTransition,
  release,
  track,
  type DeliveryChannel,
} from "@/server/db/schema";
import { sameSubject, subjectOf, type CampaignSubject } from "@/server/domain/campaign-subject";
import {
  emptySkipCounts,
  planCampaignRerun,
  rerunCampaignName,
  type CopyRecipients,
  type RerunSkipCounts,
  type RerunSourceRecipient,
} from "@/server/domain/campaign-rerun";
import { creationRecord, deliveryModeOf } from "@/server/domain/message-state";
import { releaseOfCampaign, trackOfCampaign } from "@/server/repositories/campaign-subject";
import { resetMessageText, subjectIsUsable } from "@/server/repositories/campaigns";
import type { Executor } from "@/server/repositories/messages";
import { findNotContactable } from "./suppression";

/*
 * "Use again" (maintainer requests, 2026-12-17 as "Run again" and 2026-12-19).
 * The copy is a plain draft campaign: its messages are drafts that the artist
 * reviews and approves one more time, so nothing leaves without explicit
 * approval (CLAUDE.md §2.1). Each recipient gets a new listening link; no
 * token, play count or event is carried over.
 */

export interface RerunPreview {
  /** Messages that the copy would have with the same people. */
  carried: number;
  /** The contacts those messages go to. */
  people: number;
  /** Of those, the contacts who already got the original's track from it. */
  alreadyReceived: number;
  skipped: RerunSkipCounts;
  /** The original's track or release; it cannot be picked for the copy once archived. */
  subject: CampaignSubject;
  subjectArchived: boolean;
}

/** Who and how, with what the copy sends: the original's track or release, or another one. */
export type CopyOptions = {
  actorUserId: string;
  formatName: (name: string) => string;
  recipients: CopyRecipients;
} & CampaignSubject;

export type RunAgainResult =
  | { ok: true; id: string; copied: number; skipped: RerunSkipCounts }
  | { ok: false; error: "not_found" | "track_unavailable" | "nobody_left" };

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
      releaseId: campaign.releaseId,
      subjectArchivedAt: sql<Date | null>`coalesce(${release.archivedAt}, ${track.archivedAt})`,
      channelAccountId: campaign.channelAccountId,
      subjectTemplate: campaign.subjectTemplate,
      bodyTemplate: campaign.bodyTemplate,
      linkExpiryDays: campaign.linkExpiryDays,
      allowDownload: campaign.allowDownload,
      feedbackBeforeDownload: campaign.feedbackBeforeDownload,
      playLimit: campaign.playLimit,
    })
    .from(campaign)
    .leftJoin(track, trackOfCampaign)
    .leftJoin(release, releaseOfCampaign)
    .where(
      and(
        eq(campaign.workspaceId, workspaceId),
        eq(campaign.id, campaignId),
        isNull(campaign.archivedAt),
        // The sample campaign cannot be run again: its track and people are fictional.
        eq(campaign.isSample, false),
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
      instagramHandle: contact.instagramHandle,
      whatsappNumber: contact.whatsappNumber,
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
    const addresses: Record<DeliveryChannel, string | null> = {
      email: row.email,
      soundcloud: row.soundcloudUrl,
      trackstack: row.trackstackInboxUrl,
      instagram: row.instagramHandle,
      whatsapp: row.whatsappNumber,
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

/** What "Use again" would do with the same people, for the dialog; null when there is no campaign. */
export async function previewCampaignRerun(
  workspaceId: string,
  campaignId: string,
): Promise<RerunPreview | null> {
  const loaded = await loadSource(db(), workspaceId, campaignId);
  if (!loaded) return null;
  const plan = planCampaignRerun(loaded.recipients);
  return {
    carried: plan.carried.length,
    people: plan.people,
    alreadyReceived: plan.alreadyReceived,
    skipped: plan.skipped,
    subject: subjectOf(loaded.source),
    subjectArchived: loaded.source.subjectArchivedAt !== null,
  };
}

/**
 * Makes a new draft campaign from another one: the same mail account,
 * message and link settings, on the chosen track or release. With the same people, each
 * one is copied on the same channel; a message keeps the text the original
 * had (a personal text stays personal) and is a draft again. On something
 * else every message gets the shared message instead, because a personal
 * text was written about the old track. `formatName` words the copy's name
 * in the artist's language. "Deliver in each person's morning" starts off:
 * it is ticked per campaign, and the dialog would not show it being on.
 */
export async function runCampaignAgain(
  workspaceId: string,
  campaignId: string,
  options: CopyOptions,
): Promise<RunAgainResult> {
  const reRender: string[] = [];
  const result = await db().transaction(async (tx): Promise<RunAgainResult> => {
    const loaded = await loadSource(tx, workspaceId, campaignId);
    if (!loaded) return { ok: false, error: "not_found" };
    const { source, recipients } = loaded;
    if (!(await subjectIsUsable(tx, workspaceId, options))) {
      return { ok: false, error: "track_unavailable" };
    }
    const keepsSubject = sameSubject(options, subjectOf(source));
    const plan =
      options.recipients === "same"
        ? planCampaignRerun(recipients)
        : { carried: [], skipped: emptySkipCounts() };
    if (options.recipients === "same" && plan.carried.length === 0) {
      return { ok: false, error: "nobody_left" };
    }

    const [created] = await tx
      .insert(campaign)
      .values({
        workspaceId,
        trackId: options.trackId ?? null,
        releaseId: options.releaseId ?? null,
        name: rerunCampaignName(source.name, options.formatName),
        channelAccountId: source.channelAccountId,
        subjectTemplate: source.subjectTemplate,
        bodyTemplate: source.bodyTemplate,
        linkExpiryDays: source.linkExpiryDays,
        allowDownload: source.allowDownload,
        feedbackBeforeDownload: source.feedbackBeforeDownload,
        playLimit: source.playLimit,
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
      const keepText = keepsSubject && original.body !== null;
      const [draft] = await tx
        .insert(message)
        .values({
          workspaceId,
          campaignRecipientId: recipient.id,
          channelAccountId:
            deliveryModeOf(carried.channel) === "automatic" ? source.channelAccountId : null,
          toAddress: carried.address,
          subject: keepText ? original.subject : null,
          body: keepText ? original.body : null,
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
      if (!keepText) reRender.push(draft.id);
    }
    return { ok: true, id: created.id, copied: plan.carried.length, skipped: plan.skipped };
  });
  // A draft without the original's text gets the shared message, as a new
  // recipient would.
  if (result.ok) for (const messageId of reRender) await resetMessageText(workspaceId, messageId);
  return result;
}
