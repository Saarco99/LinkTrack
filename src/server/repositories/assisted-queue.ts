import "server-only";
import { and, asc, eq, exists, gte, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import { generateListenToken } from "@/server/crypto/tokens";
import { db } from "@/server/db/client";
import {
  campaign,
  campaignRecipient,
  contact,
  listenLink,
  listenLinkToken,
  message,
  release,
  track,
  workspace,
} from "@/server/db/schema";
import {
  ASSISTED_CHANNELS,
  assistedProfileUrl,
  contactAddressOn,
  instagramProfileUrl,
  isAssistedChannel,
  openedAddress,
  type AssistedChannel,
} from "@/server/domain/assisted-queue";
import type { MessageKind } from "@/server/db/schema/campaigns";
import type { DeliveryChannel } from "@/server/db/schema/contacts";
import { notContactableCode } from "@/server/domain/campaign-review";
import { NOTHING_TO_PLAY } from "@/server/domain/message-state";
import { mayStillSayUnreleased, thanksMayGo } from "@/server/domain/release-day";
import { workspaceOptOutLine } from "@/server/services/opt-out-line";
import {
  checkRecipientContactable,
  findBlockedAddresses,
  findNotContactable,
  type NotContactableReason,
} from "@/server/services/suppression";
import { followUpStillWanted } from "./follow-ups";
import { storeListenToken } from "./listen-links";
import { applyMessageTransition, type Executor } from "./messages";
import { lockTrackRelease } from "./release-day";
import { listSilentTracks } from "./releases";
import { ensureListenLink, markContacted } from "./sending";
import { releaseOfCampaign, subjectTitle, trackOfCampaign } from "./campaign-subject";

/*
 * The send-by-hand list: approved SoundCloud, Trackstack, Instagram and WhatsApp messages in
 * `awaiting_manual` (ADR-0003 §4). Copying issues the listening token; marking
 * as sent records the artist's word that the message went out.
 */

export interface AssistedQueueItem {
  messageId: string;
  campaignId: string;
  campaignName: string;
  trackTitle: string;
  trackVersion: string | null;
  contactId: string | null;
  name: string;
  channel: AssistedChannel;
  kind: MessageKind;
  /** Stored text with the `{{listen_link}}` placeholder; the page masks it. */
  body: string | null;
  /** Null when the contact has no usable profile, inbox or chat link. */
  profileUrl: string | null;
  /** Instagram only: the public profile, opened on computers instead of the chat link. */
  instagramProfileUrl: string | null;
  /** The artist copied it before; another copy adds a token and keeps the old one working. */
  copied: boolean;
  /** The track is out by now, and the message may still say that it is not. */
  outdated: boolean;
  /**
   * Their page was opened since this message was copied, so the artist most
   * likely sent it and forgot to say so. Never for a follow-up: the first
   * message leads to the same page.
   */
  opened: boolean;
  /** Set when the contact must not get it; the page leaves these out of the list. */
  notContactable: TakenOffReason | null;
}

const recipientOfMessage = and(
  eq(campaignRecipient.workspaceId, message.workspaceId),
  eq(campaignRecipient.id, message.campaignRecipientId),
);
const campaignOfRecipient = and(
  eq(campaign.workspaceId, campaignRecipient.workspaceId),
  eq(campaign.id, campaignRecipient.campaignId),
);
const contactOfRecipient = and(
  eq(contact.workspaceId, campaignRecipient.workspaceId),
  eq(contact.id, campaignRecipient.contactId),
);

/** Also of someone whose contact was deleted, while the campaign still knows it. */
const recipientName = sql<string>`coalesce(${contact.name}, ${campaignRecipient.displayNameSnapshot}, '')`;

function waitingIn(workspaceId: string, campaignId?: string, channel?: AssistedChannel) {
  return and(
    eq(message.workspaceId, workspaceId),
    eq(message.state, "awaiting_manual"),
    channel === undefined
      ? inArray(campaignRecipient.channel, ASSISTED_CHANNELS)
      : eq(campaignRecipient.channel, channel),
    campaignId === undefined ? undefined : eq(campaignRecipient.campaignId, campaignId),
  );
}

/**
 * A listening token was issued for the `message` row of the query: on these
 * channels, the artist copied it. Looked up through the recipient's link,
 * which is indexed; the token's message is not.
 */
export const copiedBefore = (executor: Executor) => copied(executor);

/**
 * The same for the text as it was last approved: a copy from before the artist
 * took the message back to edit it says nothing about the new text.
 */
const copiedSinceApproval = (executor: Executor) =>
  copied(
    executor,
    or(isNull(message.approvedAt), gte(listenLinkToken.issuedAt, message.approvedAt)),
  );

const copied = (executor: Executor, when?: SQL) =>
  exists(
    executor
      .select({ one: sql`1` })
      .from(listenLink)
      .innerJoin(
        listenLinkToken,
        and(
          eq(listenLinkToken.workspaceId, listenLink.workspaceId),
          eq(listenLinkToken.listenLinkId, listenLink.id),
        ),
      )
      .where(
        and(
          eq(listenLink.workspaceId, message.workspaceId),
          eq(listenLink.campaignRecipientId, message.campaignRecipientId),
          eq(listenLinkToken.messageId, message.id),
          when,
        ),
      ),
  );

/** The recipient's page was used after this message was copied. */
const openedSinceCopy = (executor: Executor) =>
  and(
    eq(message.kind, "initial"),
    exists(
      executor
        .select({ one: sql`1` })
        .from(listenLink)
        .innerJoin(
          listenLinkToken,
          and(
            eq(listenLinkToken.workspaceId, listenLink.workspaceId),
            eq(listenLinkToken.listenLinkId, listenLink.id),
          ),
        )
        .where(
          and(
            eq(listenLink.workspaceId, message.workspaceId),
            eq(listenLink.campaignRecipientId, message.campaignRecipientId),
            eq(listenLinkToken.messageId, message.id),
            or(isNull(message.approvedAt), gte(listenLinkToken.issuedAt, message.approvedAt)),
            gte(listenLink.lastActivityAt, listenLinkToken.issuedAt),
          ),
        ),
    ),
  );

/** Why a waiting message can no longer be sent. A merged contact has another message or entry. */
export type TakenOffReason = NotContactableReason | "contact_gone";

/**
 * Why each of these messages must not go out, by message id: the contact was
 * deleted or merged away, may not be messaged, or the address written on the
 * message may not.
 */
async function whyNot(
  workspaceId: string,
  rows: readonly {
    messageId: string;
    contactId: string | null;
    channel: DeliveryChannel;
    toAddress: string | null;
  }[],
): Promise<Map<string, TakenOffReason>> {
  const [contacts, addresses] = await Promise.all([
    findNotContactable(
      workspaceId,
      rows.flatMap((row) => (row.contactId ? [row.contactId] : [])),
    ),
    findBlockedAddresses(workspaceId, rows),
  ]);
  return new Map(
    rows.flatMap(({ messageId, contactId }) => {
      const block = addresses.get(messageId);
      const reason =
        (contactId === null ? "contact_gone" : contacts.get(contactId)) ??
        (block === undefined
          ? undefined
          : block === "address_opted_out"
            ? "opted_out"
            : "do_not_contact");
      return reason === undefined ? [] : [[messageId, reason] as const];
    }),
  );
}

/**
 * Every message waiting to be sent by hand, oldest approval first, also those
 * to people who may not get one any more (`notContactable`).
 */
export async function listAssistedQueue(
  workspaceId: string,
  filter: { campaignId?: string; channel?: AssistedChannel; contactId?: string } = {},
): Promise<AssistedQueueItem[]> {
  const database = db();
  const rows = await database
    .select({
      messageId: message.id,
      campaignId: campaign.id,
      campaignName: campaign.name,
      trackTitle: subjectTitle,
      trackVersion: track.version,
      contactId: campaignRecipient.contactId,
      name: recipientName,
      channel: campaignRecipient.channel,
      kind: message.kind,
      body: message.body,
      toAddress: message.toAddress,
      soundcloudUrl: contact.soundcloudUrl,
      trackstackInboxUrl: contact.trackstackInboxUrl,
      instagramHandle: contact.instagramHandle,
      whatsappNumber: contact.whatsappNumber,
      copied: copiedSinceApproval(database),
      opened: sql<boolean>`coalesce(${openedSinceCopy(database)}, false)`,
      approvedAt: message.approvedAt,
      releaseThanks: campaign.releaseThanks,
      releaseId: campaign.releaseId,
      trackReleasedAt: track.releasedAt,
    })
    .from(message)
    .innerJoin(campaignRecipient, recipientOfMessage)
    .innerJoin(campaign, campaignOfRecipient)
    .leftJoin(track, trackOfCampaign)
    .leftJoin(release, releaseOfCampaign)
    .leftJoin(contact, contactOfRecipient)
    .where(
      and(
        waitingIn(workspaceId, filter.campaignId, filter.channel),
        filter.contactId === undefined
          ? undefined
          : eq(campaignRecipient.contactId, filter.contactId),
      ),
    )
    .orderBy(asc(message.queuedAt), asc(message.id))
    .limit(500);
  const blocked = await whyNot(workspaceId, rows);
  return rows.flatMap(
    ({
      toAddress,
      soundcloudUrl,
      trackstackInboxUrl,
      instagramHandle,
      whatsappNumber,
      channel,
      approvedAt,
      releaseThanks,
      releaseId,
      trackReleasedAt,
      ...row
    }) => {
      if (!isAssistedChannel(channel)) return [];
      const current = contactAddressOn(channel, {
        soundcloudUrl,
        trackstackInboxUrl,
        instagramHandle,
        whatsappNumber,
      });
      return [
        {
          ...row,
          channel,
          copied: Boolean(row.copied),
          outdated: mayStillSayUnreleased({
            body: row.body,
            approvedAt,
            releaseThanks,
            releaseId,
            trackReleasedAt,
          }),
          profileUrl: assistedProfileUrl(channel, { current, written: toAddress }),
          instagramProfileUrl:
            channel === "instagram"
              ? instagramProfileUrl(openedAddress(channel, { current, written: toAddress }))
              : null,
          notContactable: blocked.get(row.messageId) ?? null,
        },
      ];
    },
  );
}

/**
 * How many messages wait to be sent by hand on each channel that has any, in
 * the workspace or one campaign. Those to people who may not get one any more
 * do not count: the artist cannot send them.
 */
export async function countAssistedByChannel(
  workspaceId: string,
  filter: { campaignId?: string } = {},
): Promise<Map<AssistedChannel, number>> {
  const rows = await db()
    .select({
      messageId: message.id,
      contactId: campaignRecipient.contactId,
      channel: campaignRecipient.channel,
      toAddress: message.toAddress,
    })
    .from(message)
    .innerJoin(campaignRecipient, recipientOfMessage)
    .where(waitingIn(workspaceId, filter.campaignId));
  const blocked = await whyNot(workspaceId, rows);
  const counts = new Map<AssistedChannel, number>();
  for (const { messageId, channel } of rows) {
    if (!isAssistedChannel(channel) || blocked.has(messageId)) continue;
    counts.set(channel, (counts.get(channel) ?? 0) + 1);
  }
  return counts;
}

/**
 * "Clear": cancels the waiting messages to people who may not get one any
 * more, with the reason, as copying one of them would.
 */
export async function clearNotContactable(
  workspaceId: string,
  filter: { campaignId?: string; channel?: AssistedChannel } = {},
  now: Date = new Date(),
): Promise<number> {
  const waiting = await listAssistedQueue(workspaceId, filter);
  let cleared = 0;
  for (const { messageId, notContactable } of waiting) {
    if (notContactable === null) continue;
    await db().transaction(async (tx) => {
      const locked = await lockWaiting(tx, workspaceId, messageId);
      if (!locked.ok) return;
      const recipientId = locked.row.campaignRecipientId;
      // Checked again under the lock: they may be fine to message by now.
      if (await suppressIfNotContactable(tx, workspaceId, messageId, recipientId, now)) cleared++;
    });
  }
  return cleared;
}

/** The artist sent something by hand before, so the page need not explain it at length. */
export async function hasSentByHand(workspaceId: string): Promise<boolean> {
  const [row] = await db()
    .select({ id: message.id })
    .from(message)
    .innerJoin(campaignRecipient, recipientOfMessage)
    .where(
      and(
        eq(message.workspaceId, workspaceId),
        eq(message.state, "sent"),
        inArray(campaignRecipient.channel, ASSISTED_CHANNELS),
      ),
    )
    .limit(1);
  return row !== undefined;
}

/** Why a message cannot be copied or marked as sent. Codes only. */
export type AssistedQueueError =
  /** Not in this workspace, or not a message sent by hand. */
  | "not_found"
  /** Already sent, cancelled, or not approved. */
  | "not_waiting"
  /** Taken off the list: the person opted out or is marked do not contact. */
  | "opted_out"
  | "do_not_contact"
  | "contact_erased"
  | "contact_merged"
  /** Taken off the list: the person opened the link or replied since. */
  | "follow_up_not_needed"
  | "link_expired"
  | "link_revoked"
  /** Marked as sent before it was ever copied, so it could not carry the link. */
  | "not_copied"
  /** An "It's out" thank-you while its track is not out (Not out yet). */
  | "track_not_out"
  /** Back to draft: the track, or one on the release, has nothing to play any more. */
  | typeof NOTHING_TO_PLAY
  /** The same, but it was copied before and may be on its way, so it stays on the list. */
  | "audio_gone"
  | "invalid_message";

export type AssistedCopyGrant =
  | {
      ok: true;
      channel: AssistedChannel;
      storedBody: string;
      kind: MessageKind;
      contactId: string | null;
      /** The only copy of the raw token: hand it to the artist, never store or log it. */
      token: string;
      /** Null when the artist turned the opt-out line off. */
      optOutLine: string | null;
      profileUrl: string | null;
    }
  | { ok: false; error: AssistedQueueError };

async function lockWaiting(executor: Executor, workspaceId: string, messageId: string) {
  const [row] = await executor
    .select({
      state: message.state,
      kind: message.kind,
      body: message.body,
      toAddress: message.toAddress,
      openedAddresses: message.openedAddresses,
      campaignRecipientId: message.campaignRecipientId,
      campaignId: campaign.id,
      contactId: campaignRecipient.contactId,
      channel: campaignRecipient.channel,
      allowDownload: campaign.allowDownload,
      optOutLine: workspace.optOutLine,
      optOutLineEnabled: workspace.optOutLineEnabled,
      soundcloudUrl: contact.soundcloudUrl,
      trackstackInboxUrl: contact.trackstackInboxUrl,
      instagramHandle: contact.instagramHandle,
      whatsappNumber: contact.whatsappNumber,
      releaseThanks: campaign.releaseThanks,
      trackReleasedAt: track.releasedAt,
    })
    .from(message)
    .innerJoin(campaignRecipient, recipientOfMessage)
    .innerJoin(campaign, campaignOfRecipient)
    .innerJoin(workspace, eq(workspace.id, message.workspaceId))
    .leftJoin(track, trackOfCampaign)
    .leftJoin(contact, contactOfRecipient)
    .where(and(eq(message.workspaceId, workspaceId), eq(message.id, messageId)))
    .for("update", { of: message });
  if (!row || !isAssistedChannel(row.channel))
    return { ok: false as const, error: "not_found" as const };
  if (row.state !== "awaiting_manual") return { ok: false as const, error: "not_waiting" as const };
  return { ok: true as const, row: { ...row, channel: row.channel } };
}

/**
 * The opt-out check before the artist delivers (ADR-0003 §6): a message to
 * someone who may no longer be contacted leaves the list as `cancelled`.
 */
async function suppressIfNotContactable(
  executor: Executor,
  workspaceId: string,
  messageId: string,
  campaignRecipientId: string,
  now: Date,
): Promise<AssistedQueueError | null> {
  const contactability = await checkRecipientContactable(workspaceId, campaignRecipientId, {
    tx: executor,
  });
  if (contactability.contactable) return null;
  await applyMessageTransition(executor, {
    workspaceId,
    messageId,
    event: "suppress",
    actor: "system",
    set: { errorCode: notContactableCode(contactability) },
    now,
  });
  return contactability.reason === "not_found" ? "not_found" : contactability.reason;
}

/** The track of a release thank-you message; null for any other message. */
async function thanksTrackOf(executor: Executor, workspaceId: string, messageId: string) {
  const [row] = await executor
    .select({ trackId: campaign.trackId })
    .from(message)
    .innerJoin(campaignRecipient, recipientOfMessage)
    .innerJoin(campaign, campaignOfRecipient)
    .where(
      and(
        eq(message.workspaceId, workspaceId),
        eq(message.id, messageId),
        eq(campaign.releaseThanks, true),
      ),
    );
  return row?.trackId ?? null;
}

/**
 * Keeps where "Open profile" leads now with the message. That is the person
 * who gets it, and who can opt out with its link, also after their contact is
 * edited or erased.
 */
async function rememberOpenedAddress(
  executor: Executor,
  workspaceId: string,
  messageId: string,
  row: Extract<Awaited<ReturnType<typeof lockWaiting>>, { ok: true }>["row"],
): Promise<void> {
  const opened = openedAddress(row.channel, {
    current: contactAddressOn(row.channel, row),
    written: row.toAddress,
  });
  const known = row.openedAddresses ?? [];
  if (opened === null || known.includes(opened)) return;
  await executor
    .update(message)
    .set({ openedAddresses: [...known, opened] })
    .where(and(eq(message.workspaceId, workspaceId), eq(message.id, messageId)));
}

/** The artist copied the message as it was last approved: a listening token was issued for it. */
async function wasCopied(executor: Executor, workspaceId: string, messageId: string) {
  const [row] = await executor
    .select({ id: message.id })
    .from(message)
    .where(
      and(
        eq(message.workspaceId, workspaceId),
        eq(message.id, messageId),
        copiedSinceApproval(executor),
      ),
    );
  return row !== undefined;
}

/**
 * "Copy message": checks the opt-out, for a follow-up that it is still
 * wanted, and that there is something to play, exactly where the send job
 * checks for email, then issues a new
 * listening token tied to this message. Copying again issues another token;
 * the earlier ones keep working, and the first one started the link's expiry.
 */
export async function issueAssistedCopy(
  workspaceId: string,
  messageId: string,
  now: Date = new Date(),
): Promise<AssistedCopyGrant> {
  return db().transaction(async (tx) => {
    // A thank-you's track is locked before the message (lock order in release-day.ts).
    const thanksTrackId = await thanksTrackOf(tx, workspaceId, messageId);
    if (thanksTrackId !== null) await lockTrackRelease(tx, workspaceId, thanksTrackId);
    const locked = await lockWaiting(tx, workspaceId, messageId);
    if (!locked.ok) return locked;
    const { row } = locked;

    const blocked = await suppressIfNotContactable(
      tx,
      workspaceId,
      messageId,
      row.campaignRecipientId,
      now,
    );
    if (blocked) return { ok: false, error: blocked };
    if (
      row.kind === "follow_up" &&
      !(await followUpStillWanted(tx, workspaceId, row.campaignRecipientId))
    ) {
      await applyMessageTransition(tx, {
        workspaceId,
        messageId,
        event: "suppress",
        actor: "system",
        set: { errorCode: "follow_up_not_needed" },
        now,
      });
      return { ok: false, error: "follow_up_not_needed" };
    }
    if (!thanksMayGo(row)) {
      // Never copied: approved in a race with Not out yet, so back to draft.
      // Copied before: it may be on its way, so it stays to be marked as sent.
      if (!(await wasCopied(tx, workspaceId, messageId))) {
        await applyMessageTransition(tx, {
          workspaceId,
          messageId,
          event: "hold_for_release",
          actor: "system",
          now,
        });
      }
      return { ok: false, error: "track_not_out" };
    }
    // The audio was taken away after the approval: nobody gets an empty page.
    if ((await listSilentTracks(workspaceId, row.campaignId, tx)).length > 0) {
      // A draft can be approved and sent again, so not one that may be with them already.
      if (await wasCopied(tx, workspaceId, messageId)) return { ok: false, error: "audio_gone" };
      await applyMessageTransition(tx, {
        workspaceId,
        messageId,
        event: "hold_for_audio",
        actor: "system",
        set: { errorCode: NOTHING_TO_PLAY },
        now,
      });
      return { ok: false, error: NOTHING_TO_PLAY };
    }
    if (!row.body) return { ok: false, error: "invalid_message" };

    const linkId = await ensureListenLink(tx, workspaceId, row.campaignRecipientId, {
      allowDownload: row.allowDownload,
    });
    const issued = generateListenToken();
    const stored = await storeListenToken(
      workspaceId,
      linkId,
      { hash: issued.hash, issuedAt: now, messageId },
      tx,
    );
    if (!stored.ok) {
      if (stored.error === "expired") return { ok: false, error: "link_expired" };
      if (stored.error === "revoked") return { ok: false, error: "link_revoked" };
      return { ok: false, error: "not_found" };
    }
    await rememberOpenedAddress(tx, workspaceId, messageId, row);
    return {
      ok: true,
      channel: row.channel,
      storedBody: row.body,
      kind: row.kind,
      contactId: row.contactId,
      token: issued.token,
      optOutLine: workspaceOptOutLine(row.optOutLine, row.optOutLineEnabled),
      profileUrl: assistedProfileUrl(row.channel, {
        current: contactAddressOn(row.channel, row),
        written: row.toAddress,
      }),
    };
  });
}

export type AssistedSentResult = { ok: true } | { ok: false; error: AssistedQueueError };

/**
 * "Mark as sent": the artist sent it on the platform. The opt-out is checked
 * again, and the message must have been copied, so what went out carried the
 * recipient's own listening link. Whether a follow-up is still wanted is only
 * checked at copy time: once copied, it may already be in their inbox.
 */
export async function markAssistedSent(
  workspaceId: string,
  messageId: string,
  actorUserId: string,
  now: Date = new Date(),
): Promise<AssistedSentResult> {
  return db().transaction(async (tx) => {
    const locked = await lockWaiting(tx, workspaceId, messageId);
    if (!locked.ok) return locked;

    const blocked = await suppressIfNotContactable(
      tx,
      workspaceId,
      messageId,
      locked.row.campaignRecipientId,
      now,
    );
    if (blocked) return { ok: false, error: blocked };

    if (!(await wasCopied(tx, workspaceId, messageId))) return { ok: false, error: "not_copied" };

    const result = await applyMessageTransition(tx, {
      workspaceId,
      messageId,
      event: "mark_sent",
      actor: "user",
      actorUserId,
      now,
    });
    if (!result.ok) return { ok: false, error: "not_waiting" };
    await rememberOpenedAddress(tx, workspaceId, messageId, locked.row);
    await markContacted(tx, workspaceId, messageId, now);
    return { ok: true };
  });
}

export type AssistedCheckResult =
  { ok: true } | { ok: false; error: AssistedQueueError; name: string };

/**
 * Whether "Mark as sent" would still work, without changing anything: another
 * window may have answered while the artist was in the chat.
 */
export async function checkAssisted(
  workspaceId: string,
  messageId: string,
): Promise<AssistedCheckResult> {
  const [row] = await db()
    .select({
      state: message.state,
      channel: campaignRecipient.channel,
      campaignRecipientId: message.campaignRecipientId,
      name: recipientName,
    })
    .from(message)
    .innerJoin(campaignRecipient, recipientOfMessage)
    .leftJoin(contact, contactOfRecipient)
    .where(and(eq(message.workspaceId, workspaceId), eq(message.id, messageId)));
  if (!row || !isAssistedChannel(row.channel)) return { ok: false, error: "not_found", name: "" };
  const { name } = row;
  if (row.state !== "awaiting_manual") return { ok: false, error: "not_waiting", name };
  const contactability = await checkRecipientContactable(workspaceId, row.campaignRecipientId);
  if (!contactability.contactable) return { ok: false, error: contactability.reason, name };
  if (!(await wasCopied(db(), workspaceId, messageId))) {
    return { ok: false, error: "not_copied", name };
  }
  return { ok: true };
}

export type AssistedEditResult =
  { ok: true; campaignId: string } | { ok: false; error: AssistedQueueError };

/**
 * Takes a waiting message back to a draft, so its text can be changed. It
 * needs a new approval, like any draft.
 */
export async function takeBackToEdit(
  workspaceId: string,
  messageId: string,
  actorUserId: string,
): Promise<AssistedEditResult> {
  return db().transaction(async (tx) => {
    const locked = await lockWaiting(tx, workspaceId, messageId);
    if (!locked.ok) return locked;
    for (const event of ["cancel", "reopen"] as const) {
      const result = await applyMessageTransition(tx, {
        workspaceId,
        messageId,
        event,
        actor: "user",
        actorUserId,
      });
      if (!result.ok) return { ok: false, error: "not_waiting" };
    }
    const [row] = await tx
      .select({ campaignId: campaignRecipient.campaignId })
      .from(campaignRecipient)
      .where(
        and(
          eq(campaignRecipient.workspaceId, workspaceId),
          eq(campaignRecipient.id, locked.row.campaignRecipientId),
        ),
      );
    return row ? { ok: true, campaignId: row.campaignId } : { ok: false, error: "not_found" };
  });
}

/** Takes a waiting message off the list without sending it (for example, a closed inbox). */
export async function removeFromAssistedQueue(
  workspaceId: string,
  messageId: string,
  actorUserId: string,
): Promise<AssistedSentResult> {
  return db().transaction(async (tx) => {
    const locked = await lockWaiting(tx, workspaceId, messageId);
    if (!locked.ok) return locked;
    const result = await applyMessageTransition(tx, {
      workspaceId,
      messageId,
      event: "cancel",
      actor: "user",
      actorUserId,
    });
    return result.ok ? { ok: true } : { ok: false, error: "not_waiting" };
  });
}
