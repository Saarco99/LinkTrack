import "server-only";
import { and, eq, inArray, notInArray, or, sql, type SQL } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { blindIndex } from "@/server/crypto/blind-index";
import { encrypt } from "@/server/crypto/encryption";
import { keyring, type Keyring } from "@/server/crypto/keyring";
import { db } from "@/server/db/client";
import { pgErrorCode } from "@/server/db/errors";
import {
  campaign,
  campaignRecipient,
  contact,
  feedback,
  listenEvent,
  listenLink,
  listenSession,
  message,
  messageTransition,
  reply,
  suppression,
  track,
  workspace,
} from "@/server/db/schema";
import { deliveryModeOf } from "@/server/domain/message-state";
import {
  SAMPLE_CONTACTS,
  SAMPLE_RECIPIENTS,
  SAMPLE_TRACK_DURATION_SECONDS,
  hoursAfter,
  linkTotals,
  sentAtFor,
  sentTransitions,
  sessionEvents,
  sessionHeard,
  sessionLastSeen,
  transitionTimes,
  type SampleCommentKey,
} from "@/server/domain/sample-data";
import { suppressionIndexInput } from "@/server/domain/suppression";

/** The words of the sample data, in the artist's language. */
export interface SampleTexts {
  trackTitle: string;
  trackVersion: string;
  genre: string;
  trackNotes: string;
  campaignName: string;
  /** With merge fields, as the campaign's shared message. */
  subjectTemplate: string;
  bodyTemplate: string;
  /** As delivered to one person; the body keeps the `{{listen_link}}` placeholder. */
  subject: string;
  bodyFor: (firstName: string) => string;
  comments: Record<SampleCommentKey, string>;
  replySnippet: string;
}

export interface SampleDataStatus {
  /** Sample data is in the workspace: the banner shows, with "Remove sample data". */
  present: boolean;
  /** A new workspace with no track and no campaign, archived ones included. */
  canAdd: boolean;
}

export async function getSampleDataStatus(workspaceId: string): Promise<SampleDataStatus> {
  const database = db();
  const [samples, tracks, campaigns] = await Promise.all([
    database
      .select({ one: sql`1` })
      .from(track)
      .where(and(eq(track.workspaceId, workspaceId), eq(track.isSample, true)))
      .union(
        database
          .select({ one: sql`1` })
          .from(contact)
          .where(and(eq(contact.workspaceId, workspaceId), eq(contact.isSample, true))),
      )
      .limit(1),
    database.$count(track, eq(track.workspaceId, workspaceId)),
    database.$count(campaign, eq(campaign.workspaceId, workspaceId)),
  ]);
  const present = samples.length > 0;
  return { present, canAdd: !present && tracks === 0 && campaigns === 0 };
}

export type AddSampleDataResult =
  { ok: true; campaignId: string } | { ok: false; error: "not_empty" | "already_added" };

export interface AddSampleDataInput {
  /** Approves the sample messages in their history, as the artist would have. */
  userId: string;
  texts: SampleTexts;
  now?: Date;
  ring?: Keyring;
}

function firstName(name: string): string {
  return name.split(" ")[0] ?? name;
}

/**
 * Fills a new workspace with the sample track, contacts and one finished
 * campaign, in one transaction. Nothing here is sent or can be: the messages
 * are written as already sent, no listening token is issued (so no sample
 * link can be opened), and sample contacts are blocked from every channel
 * (`services/suppression.ts`). Listening activity is written directly as
 * events, never as fake HTTP traffic.
 */
export async function addSampleData(
  workspaceId: string,
  { userId, texts, now = new Date(), ring = keyring() }: AddSampleDataInput,
): Promise<AddSampleDataResult> {
  return db().transaction(async (tx) => {
    // Serializes two clicks: the second sees the first one's rows.
    await tx
      .select({ id: workspace.id })
      .from(workspace)
      .where(eq(workspace.id, workspaceId))
      .for("update");
    const samples = await tx.$count(
      contact,
      and(eq(contact.workspaceId, workspaceId), eq(contact.isSample, true)),
    );
    const tracks = await tx.$count(track, eq(track.workspaceId, workspaceId));
    const campaigns = await tx.$count(campaign, eq(campaign.workspaceId, workspaceId));
    if (samples > 0) return { ok: false, error: "already_added" };
    if (tracks > 0 || campaigns > 0) return { ok: false, error: "not_empty" };

    const [sampleTrack] = await tx
      .insert(track)
      .values({
        workspaceId,
        title: texts.trackTitle,
        version: texts.trackVersion,
        genre: texts.genre,
        bpm: 124,
        musicalKey: "A minor",
        durationSeconds: SAMPLE_TRACK_DURATION_SECONDS,
        highlightSeconds: 190,
        notes: texts.trackNotes,
        isSample: true,
      })
      .returning({ id: track.id });
    if (!sampleTrack) throw new Error("sample track insert returned no row");

    const sentAtByKey = new Map(
      SAMPLE_RECIPIENTS.map((entry) => [entry.contactKey, sentAtFor(entry, now)]),
    );
    const contacts = await tx
      .insert(contact)
      .values(
        SAMPLE_CONTACTS.map((entry) => ({
          workspaceId,
          name: entry.name,
          role: entry.role,
          country: entry.country,
          genres: entry.genres,
          preferredChannel: entry.channel,
          email: entry.channel === "email" ? entry.address : null,
          emailNormalized: entry.channel === "email" ? entry.address : null,
          soundcloudUrl: entry.channel === "soundcloud" ? entry.address : null,
          soundcloudUrlNormalized: entry.channel === "soundcloud" ? entry.address : null,
          // The picture finder must never look up a sample profile on SoundCloud.
          soundcloudAvatarCheckedAt: entry.channel === "soundcloud" ? now : null,
          trackstackInboxUrl: entry.channel === "trackstack" ? entry.address : null,
          lastContactedAt: sentAtByKey.get(entry.key) ?? null,
          isSample: true,
        })),
      )
      .returning({ id: contact.id, name: contact.name });
    const contactIds = new Map(
      SAMPLE_CONTACTS.map((entry) => [
        entry.key,
        contacts.find((row) => row.name === entry.name)?.id,
      ]),
    );

    const firstSentAt = Math.min(
      ...SAMPLE_RECIPIENTS.map((entry) => sentAtFor(entry, now).getTime()),
    );
    const [sampleCampaign] = await tx
      .insert(campaign)
      .values({
        workspaceId,
        trackId: sampleTrack.id,
        name: texts.campaignName,
        subjectTemplate: texts.subjectTemplate,
        bodyTemplate: texts.bodyTemplate,
        linkExpiryDays: 30,
        status: "completed",
        createdBy: userId,
        isSample: true,
        createdAt: new Date(firstSentAt - 3_600_000),
      })
      .returning({ id: campaign.id });
    if (!sampleCampaign) throw new Error("sample campaign insert returned no row");

    for (const entry of SAMPLE_RECIPIENTS) {
      const person = SAMPLE_CONTACTS.find((candidate) => candidate.key === entry.contactKey);
      const contactId = contactIds.get(entry.contactKey);
      if (!person || !contactId) throw new Error("sample recipient without a contact");
      const sentAt = sentAtFor(entry, now);
      const [recipient] = await tx
        .insert(campaignRecipient)
        .values({
          workspaceId,
          campaignId: sampleCampaign.id,
          contactId,
          channel: person.channel,
          displayNameSnapshot: person.name,
          createdAt: sentAt,
        })
        .returning({ id: campaignRecipient.id });
      if (!recipient) throw new Error("sample recipient insert returned no row");

      const transitions = sentTransitions(person.channel);
      const times = transitionTimes(transitions.length, sentAt);
      const approvedAt = times[1] ?? sentAt;
      const [sent] = await tx
        .insert(message)
        .values({
          workspaceId,
          campaignRecipientId: recipient.id,
          toAddress: person.address,
          subject: deliveryModeOf(person.channel) === "automatic" ? texts.subject : null,
          body: texts.bodyFor(firstName(person.name)),
          state: "sent",
          approvedAt,
          approvedBy: userId,
          queuedAt: deliveryModeOf(person.channel) === "automatic" ? times[2] : null,
          sentAt,
          attempts: deliveryModeOf(person.channel) === "automatic" ? 1 : 0,
          createdAt: times[0],
        })
        .returning({ id: message.id });
      if (!sent) throw new Error("sample message insert returned no row");
      await tx.insert(messageTransition).values(
        transitions.map((record, index) => ({
          workspaceId,
          messageId: sent.id,
          fromState: record.fromState,
          toState: record.toState,
          actorKind: record.actorKind,
          actorUserId: record.actorKind === "user" ? userId : null,
          reason: record.reason,
          createdAt: times[index],
        })),
      );

      const totals = linkTotals(entry, sentAt);
      const [link] = await tx
        .insert(listenLink)
        .values({
          workspaceId,
          campaignRecipientId: recipient.id,
          // No token row is written: the link exists for the report only and
          // no address can ever open it.
          tokenIssuedAt: sentAt,
          expiresAt: new Date(sentAt.getTime() + 30 * 86_400_000),
          ...totals,
          createdAt: sentAt,
        })
        .returning({ id: listenLink.id });
      if (!link) throw new Error("sample link insert returned no row");

      for (const session of entry.sessions) {
        const startedAt = hoursAfter(sentAt, session.afterHours);
        const sessionId = crypto.randomUUID();
        await tx.insert(listenSession).values({
          id: sessionId,
          workspaceId,
          listenLinkId: link.id,
          startedAt,
          uaClass: session.uaClass,
          listenedMs: session.listenedMs,
          heard: sessionHeard(session),
          lastSeenAt: sessionLastSeen(session, startedAt),
        });
        await tx.insert(listenEvent).values(
          sessionEvents(session, startedAt).map((event) => ({
            workspaceId,
            listenSessionId: sessionId,
            type: event.type,
            createdAt: event.at,
          })),
        );
      }

      if (entry.feedback) {
        const at = hoursAfter(sentAt, entry.feedback.afterHours);
        await tx.insert(feedback).values({
          workspaceId,
          listenLinkId: link.id,
          rating: entry.feedback.rating,
          willPlay: entry.feedback.willPlay,
          comment: entry.feedback.comment === null ? null : texts.comments[entry.feedback.comment],
          createdAt: at,
          updatedAt: at,
        });
      }
      if (entry.reply) {
        await tx.insert(reply).values({
          workspaceId,
          messageId: sent.id,
          // There is no inbox behind sample data: the reply reads as logged by hand.
          source: "manual",
          receivedAt: hoursAfter(sentAt, entry.reply.afterHours),
          snippet: texts.replySnippet,
        });
      }
      if (entry.optOutAfterHours !== undefined) {
        // Written directly, without the audit entry a real opt-out gets: it is
        // marked as sample and goes with the rest.
        await tx.insert(suppression).values({
          workspaceId,
          channel: person.channel,
          source: "listening_page",
          valueEncrypted: encrypt("suppression", person.address, ring),
          valueHmac: blindIndex(
            "suppression",
            suppressionIndexInput({ workspaceId, channel: person.channel, value: person.address }),
            ring,
          ),
          isSample: true,
          createdAt: hoursAfter(sentAt, entry.optOutAfterHours),
        });
      }
    }
    return { ok: true, campaignId: sampleCampaign.id };
  });
}

export type RemoveSampleDataResult =
  | { ok: true; removed: boolean }
  /** Real data points at a sample row; nothing was removed. */
  | { ok: false; error: "in_use" };

/**
 * Removes the sample data and only it: rows marked `is_sample`, and what
 * hangs off the sample campaign (recipients, messages, links, sessions,
 * events, feedback, replies) through its cascades. Real rows are never
 * matched. If real data refers to a sample row, the database refuses and the
 * whole removal is rolled back.
 */
export async function removeSampleData(workspaceId: string): Promise<RemoveSampleDataResult> {
  try {
    return await db().transaction(async (tx) => {
      const campaigns = await tx
        .delete(campaign)
        .where(and(eq(campaign.workspaceId, workspaceId), eq(campaign.isSample, true)))
        .returning({ id: campaign.id });
      const suppressions = await tx
        .delete(suppression)
        .where(and(eq(suppression.workspaceId, workspaceId), eq(suppression.isSample, true)))
        .returning({ id: suppression.id });
      const contacts = await tx
        .delete(contact)
        .where(and(eq(contact.workspaceId, workspaceId), eq(contact.isSample, true)))
        .returning({ id: contact.id });
      const tracks = await tx
        .delete(track)
        .where(and(eq(track.workspaceId, workspaceId), eq(track.isSample, true)))
        .returning({ id: track.id });
      const removed = campaigns.length + suppressions.length + contacts.length + tracks.length > 0;
      return { ok: true as const, removed };
    });
  } catch (error) {
    // 23503: a foreign key still points at a sample row.
    if (pgErrorCode(error) === "23503") return { ok: false, error: "in_use" };
    throw error;
  }
}

/** Recipients of sample campaigns, for totals that must leave sample activity out. */
function sampleRecipientIds() {
  return db()
    .select({ id: campaignRecipient.id })
    .from(campaignRecipient)
    .innerJoin(
      campaign,
      and(
        eq(campaign.workspaceId, campaignRecipient.workspaceId),
        eq(campaign.id, campaignRecipient.campaignId),
      ),
    )
    .where(eq(campaign.isSample, true));
}

/**
 * Whether a message belongs to a sample campaign or to a real one, for totals
 * that show one or the other but never the two added up.
 */
export function messageInSample(campaignRecipientId: AnyPgColumn, isSample: boolean): SQL {
  return isSample
    ? inArray(campaignRecipientId, sampleRecipientIds())
    : notSampleMessage(campaignRecipientId);
}

/** Messages that are not part of the sample data. */
export function notSampleMessage(campaignRecipientId: AnyPgColumn): SQL {
  return notInArray(campaignRecipientId, sampleRecipientIds());
}

/** Listening links that are not part of the sample data. */
export function notSampleLink(listenLinkId: AnyPgColumn): SQL {
  return notInArray(
    listenLinkId,
    db()
      .select({ id: listenLink.id })
      .from(listenLink)
      .where(inArray(listenLink.campaignRecipientId, sampleRecipientIds())),
  );
}

/** Replies that are not part of the sample data. */
export function notSampleReply(messageId: AnyPgColumn): SQL {
  return notInArray(
    messageId,
    db()
      .select({ id: message.id })
      .from(message)
      .where(inArray(message.campaignRecipientId, sampleRecipientIds())),
  );
}

/** Whether a campaign, a track or a contact is sample data, for the guards in actions. */
export async function isSampleCampaign(workspaceId: string, campaignId: string): Promise<boolean> {
  const [row] = await db()
    .select({ isSample: campaign.isSample })
    .from(campaign)
    .where(and(eq(campaign.workspaceId, workspaceId), eq(campaign.id, campaignId)));
  return row?.isSample ?? false;
}

export async function isSampleTrack(workspaceId: string, trackId: string): Promise<boolean> {
  const [row] = await db()
    .select({ isSample: track.isSample })
    .from(track)
    .where(and(eq(track.workspaceId, workspaceId), eq(track.id, trackId)));
  return row?.isSample ?? false;
}

/** Whether a message belongs to a sample campaign or goes to a sample contact. */
export async function isSampleMessage(workspaceId: string, messageId: string): Promise<boolean> {
  const [row] = await db()
    .select({ one: sql`1` })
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
      contact,
      and(
        eq(contact.workspaceId, campaignRecipient.workspaceId),
        eq(contact.id, campaignRecipient.contactId),
      ),
    )
    .where(
      and(
        eq(message.workspaceId, workspaceId),
        eq(message.id, messageId),
        or(eq(campaign.isSample, true), eq(contact.isSample, true)),
      ),
    );
  return row !== undefined;
}
