import "server-only";
import { campaignRecipient, listenLink, message, messageTransition } from "@/server/db/schema";
import { inGroups } from "@/server/db/groups";
import type { RecipientChannel } from "@/server/domain/campaigns";
import { creationRecord, type TransitionActor } from "@/server/domain/message-state";
import type { Executor } from "./messages";

/** One person on one channel, with the first message they would get. */
export interface NewDraft {
  contactId: string;
  channel: RecipientChannel;
  name: string | null;
  toAddress: string;
  channelAccountId: string | null;
  subject: string | null;
  body: string | null;
  /** The artist wrote it for this person; null when nobody knows (`message.own_text`). */
  ownText: boolean | null;
  allowDownload: boolean;
  playLimit: number | null;
}

const keyOf = (row: { contactId: string | null; channel: RecipientChannel }) =>
  `${row.contactId}:${row.channel}`;

/**
 * Puts people in a campaign, each with a link, a draft and its first log line,
 * in groups: one trip to the database per person made a long list take
 * seconds, with the campaign locked. The caller has checked who may be
 * written to, and names each contact once per channel. Someone the campaign
 * already has on that channel is left alone. Returns how many joined.
 */
export async function insertDrafts(
  tx: Executor,
  target: {
    workspaceId: string;
    campaignId: string;
    actorKind: TransitionActor;
    actorUserId: string | null;
  },
  drafts: readonly NewDraft[],
): Promise<number> {
  const { workspaceId, campaignId, actorUserId } = target;
  const record = creationRecord(target.actorKind);
  let joined = 0;
  for (const group of inGroups(drafts)) {
    const recipients = await tx
      .insert(campaignRecipient)
      .values(
        group.map(({ contactId, channel, name }) => ({
          workspaceId,
          campaignId,
          contactId,
          channel,
          displayNameSnapshot: name,
        })),
      )
      .onConflictDoNothing()
      .returning({
        id: campaignRecipient.id,
        contactId: campaignRecipient.contactId,
        channel: campaignRecipient.channel,
      });
    if (recipients.length === 0) continue;
    const byKey = new Map(group.map((draft) => [keyOf(draft), draft]));
    const added = recipients.map((recipient) => {
      const draft = byKey.get(keyOf(recipient));
      if (!draft) throw new Error("recipient insert returned an unknown row");
      return { campaignRecipientId: recipient.id, draft };
    });
    // The link exists from the start, so downloads and the play limit can
    // be set per recipient; its token is issued only on delivery.
    await tx.insert(listenLink).values(
      added.map(({ campaignRecipientId, draft }) => ({
        workspaceId,
        campaignRecipientId,
        allowDownload: draft.allowDownload,
        playLimit: draft.playLimit,
      })),
    );
    const messages = await tx
      .insert(message)
      .values(
        added.map(({ campaignRecipientId, draft }) => ({
          workspaceId,
          campaignRecipientId,
          channelAccountId: draft.channelAccountId,
          toAddress: draft.toAddress,
          subject: draft.subject,
          body: draft.body,
          ownText: draft.ownText,
        })),
      )
      .returning({ id: message.id });
    if (messages.length !== added.length) throw new Error("message insert returned too few rows");
    await tx.insert(messageTransition).values(
      messages.map(({ id }) => ({
        workspaceId,
        messageId: id,
        fromState: record.fromState,
        toState: record.toState,
        actorKind: record.actorKind,
        actorUserId,
        reason: record.reason,
      })),
    );
    joined += added.length;
  }
  return joined;
}
