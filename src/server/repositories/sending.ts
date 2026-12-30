import "server-only";
import {
  and,
  asc,
  desc,
  eq,
  gt,
  isNotNull,
  isNull,
  lt,
  lte,
  not,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { generateListenToken } from "@/server/crypto/tokens";
import type { MessageKind } from "@/server/domain/merge-fields";
import { db } from "@/server/db/client";
import {
  campaign,
  campaignRecipient,
  channelAccount,
  contact,
  listenLink,
  message,
  workspace,
} from "@/server/db/schema";
import { notContactableCode } from "@/server/domain/campaign-review";
import { DAILY_CAP_WINDOW_MS, decideSend, pickNextSendAt } from "@/server/domain/pacing";
import { thanksMayGo } from "@/server/domain/release-day";
import { NOTHING_TO_PLAY } from "@/server/domain/message-state";
import { STUCK_SENDING_MS, type AttemptResolution } from "@/server/domain/sending";
import { workspaceOptOutLine } from "@/server/services/opt-out-line";
import { checkRecipientContactable } from "@/server/services/suppression";
import { addressBounced, recordBounce } from "./bounces";
import { followUpStillWanted } from "./follow-ups";
import { isWorkspaceSuspended, workspaceSuspendedCondition } from "./platform-access";
import { storeListenToken } from "./listen-links";
import { lockTrackRelease } from "./release-day";
import { listSilentTracks } from "./releases";
import { moveWaitingEmails } from "./message-address";
import { applyMessageTransition, type Executor } from "./messages";

export interface AccountWithWork {
  workspaceId: string;
  accountId: string;
}

/**
 * Email accounts that have messages waiting or an attempt to check, across
 * all workspaces: the worker's sweep. Every later step is scoped to the
 * workspace it returns.
 */
export async function listAccountsWithWork(now: Date = new Date()): Promise<AccountWithWork[]> {
  const rows = await db()
    .selectDistinct({ workspaceId: message.workspaceId, accountId: message.channelAccountId })
    .from(message)
    .where(
      and(
        or(
          and(eq(message.state, "queued"), isDue(now)),
          // An attempt left in `sending` is checked and failed by the claim.
          eq(message.state, "sending"),
        ),
        isNotNull(message.channelAccountId),
        // A suspended owner's email waits; it is picked up again after unsuspend.
        not(workspaceSuspendedCondition(message.workspaceId)),
      ),
    );
  return rows.flatMap((row) =>
    row.accountId ? [{ workspaceId: row.workspaceId, accountId: row.accountId }] : [],
  );
}

/**
 * A queued email whose own time, if it has one, has come. One waiting for
 * later is left alone: the minute sweep finds it once it is due,
 * so no dispatch job sits waiting for hours in front of other emails.
 */
function isDue(now: Date): SQL {
  return or(isNull(message.sendAfter), lte(message.sendAfter, now)) as SQL;
}

/** One message, claimed and ready to go out. Holds the only copy of the token. */
export interface ClaimedEmail {
  messageId: string;
  /** This attempt included. */
  attempts: number;
  to: { address: string; name: string | null };
  subject: string;
  body: string;
  token: string;
  mailingAddress: string | null;
  /** Null when the artist turned the opt-out line off. */
  optOutLine: string | null;
  contactId: string;
  kind: MessageKind;
  /** The artist asked for link buttons (Pro); the plan is checked at delivery. */
  emailButtons: boolean;
}

export type ClaimResult =
  /** Another worker holds the account right now. */
  | { kind: "busy" }
  /** Nothing is waiting. */
  | { kind: "idle" }
  /** The account is paused or needs the artist. */
  | { kind: "paused" }
  /** Pace or daily cap: the next send may go at `until`. */
  | { kind: "wait"; until: Date }
  /** One message was cancelled, failed or went back to draft before sending; look again at once. */
  | { kind: "skipped" }
  | { kind: "claimed"; email: ClaimedEmail };

/**
 * Picks the account's next queued email and claims it (ADR-0003 §4), in one
 * transaction that holds the account's row lock: stuck attempts are failed,
 * pace and daily cap are checked, the opt-out and the audio are checked one last time, the
 * listening token is issued and the next pace slot is reserved. The claim is
 * committed before anything is sent, so a crash leaves the message in
 * `sending` and it is never sent twice.
 */
export async function claimNextEmail(
  workspaceId: string,
  accountId: string,
  options: { now?: Date; random?: () => number } = {},
): Promise<ClaimResult> {
  const now = options.now ?? new Date();
  const random = options.random ?? Math.random;
  return db().transaction(async (tx) => {
    const [account] = await tx
      .select({
        status: channelAccount.status,
        nextSendAt: channelAccount.nextSendAt,
        dailyCap: channelAccount.dailyCap,
        paceMinSeconds: channelAccount.paceMinSeconds,
        paceMaxSeconds: channelAccount.paceMaxSeconds,
      })
      .from(channelAccount)
      .where(and(eq(channelAccount.workspaceId, workspaceId), eq(channelAccount.id, accountId)))
      .for("update", { skipLocked: true });
    if (!account) return { kind: "busy" };
    if (account.status !== "active") return { kind: "paused" };
    if (await isWorkspaceSuspended(workspaceId, tx)) return { kind: "paused" };

    await failStuckAttempts(tx, workspaceId, accountId, now);

    const [next] = await tx
      .select({
        id: message.id,
        kind: message.kind,
        attempts: message.attempts,
        toAddress: message.toAddress,
        subject: message.subject,
        body: message.body,
        campaignRecipientId: message.campaignRecipientId,
        contactId: campaignRecipient.contactId,
        name: campaignRecipient.displayNameSnapshot,
        allowDownload: campaign.allowDownload,
        isSample: campaign.isSample,
        mailingAddress: workspace.mailingAddress,
        optOutLine: workspace.optOutLine,
        optOutLineEnabled: workspace.optOutLineEnabled,
        emailButtons: workspace.emailButtons,
        addressBounced: addressBounced(),
        contactEmail: contact.email,
        state: message.state,
        releaseThanks: campaign.releaseThanks,
        trackId: campaign.trackId,
        campaignId: campaign.id,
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
      .innerJoin(workspace, eq(workspace.id, message.workspaceId))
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
          eq(message.channelAccountId, accountId),
          eq(message.state, "queued"),
          eq(campaignRecipient.channel, "email"),
          isDue(now),
        ),
      )
      // In the order they became due: an email that waits joins the line when
      // its time comes, not when it was approved.
      .orderBy(asc(sql`coalesce(${message.sendAfter}, ${message.queuedAt})`), asc(message.id))
      .limit(1)
      .for("update", { of: message, skipLocked: true });
    if (!next) return { kind: "idle" };
    // A thank-you reads its track under a share lock (lock order in
    // release-day.ts). This step already holds the message, so it never
    // waits on the track: while Not out yet is changing it, try again later.
    // `busy` pauses this account's queue for 15 s (BUSY_RETRY_MS in jobs/email.ts).
    let trackReleasedAt: Date | null = null;
    if (next.releaseThanks && next.trackId !== null) {
      const subject = await lockTrackRelease(tx, workspaceId, next.trackId, { skipLocked: true });
      if (subject === "locked") return { kind: "busy" };
      trackReleasedAt = subject.releasedAt;
    }

    const settings = {
      dailyCap: account.dailyCap,
      paceMinSeconds: account.paceMinSeconds,
      paceMaxSeconds: account.paceMaxSeconds,
    };
    const decision = decideSend({
      settings,
      nextSendAt: account.nextSendAt,
      recentSends: await recentSends(tx, workspaceId, accountId, account.dailyCap, now),
      now,
    });
    if (decision.action === "wait") return { kind: "wait", until: decision.until };

    // The last opt-out check before delivery (ADR-0003 §6). It covers the
    // address written on the message too: the contact may have a new one since.
    const contactability = await checkRecipientContactable(workspaceId, next.campaignRecipientId, {
      tx,
    });
    // Sample data is never approved, so this is the last line of defence.
    if (next.isSample || next.contactId === null || !contactability.contactable) {
      await applyMessageTransition(tx, {
        workspaceId,
        messageId: next.id,
        event: "suppress",
        actor: "worker",
        // Also replaces the code of an earlier attempt, which is not the reason.
        set: { errorCode: contactability.contactable ? null : notContactableCode(contactability) },
        now,
      });
      return { kind: "skipped" };
    }
    // Written before the contact was corrected. Saving a contact moves their
    // emails along, so this is for one that slipped past it.
    if (next.toAddress?.toLowerCase() !== next.contactEmail?.toLowerCase()) {
      await moveWaitingEmails(tx, workspaceId, [next], next.contactEmail, { actor: "worker", now });
      return { kind: "skipped" };
    }
    // The address bounced as unknown after this was approved: sending
    // again would only bounce again and hurt the account's reputation.
    if (next.addressBounced) {
      await applyMessageTransition(tx, {
        workspaceId,
        messageId: next.id,
        event: "suppress",
        actor: "worker",
        set: { errorCode: "address_bounced" },
        now,
      });
      return { kind: "skipped" };
    }
    // "It's out" approved in a race with Not out yet: the track is private
    // again, so the message goes back to draft for a new approval.
    if (!thanksMayGo({ releaseThanks: next.releaseThanks, trackReleasedAt })) {
      await applyMessageTransition(tx, {
        workspaceId,
        messageId: next.id,
        event: "hold_for_release",
        actor: "worker",
        now,
      });
      return { kind: "skipped" };
    }
    // A follow-up approved days ago may no longer be wanted: the recipient
    // opened the link or replied since, or the link was turned off.
    if (
      next.kind === "follow_up" &&
      !(await followUpStillWanted(tx, workspaceId, next.campaignRecipientId))
    ) {
      await applyMessageTransition(tx, {
        workspaceId,
        messageId: next.id,
        event: "suppress",
        actor: "worker",
        set: { errorCode: "follow_up_not_needed" },
        now,
      });
      return { kind: "skipped" };
    }
    // The audio was taken away after the approval: nobody gets an empty page.
    // Read in one statement, so a file being replaced shows the old or the new one.
    if ((await listSilentTracks(workspaceId, next.campaignId, tx)).length > 0) {
      await applyMessageTransition(tx, {
        workspaceId,
        messageId: next.id,
        event: "hold_for_audio",
        actor: "worker",
        set: { errorCode: NOTHING_TO_PLAY },
        now,
      });
      return { kind: "skipped" };
    }

    const attempts = next.attempts + 1;
    const claimed = await applyMessageTransition(tx, {
      workspaceId,
      messageId: next.id,
      event: "claim",
      actor: "worker",
      set: { attempts },
      now,
    });
    if (!claimed.ok) return { kind: "skipped" };

    if (!next.toAddress || !next.subject || !next.body) {
      await failClaimed(tx, workspaceId, next.id, "invalid_message", now);
      return { kind: "skipped" };
    }

    const linkId = await ensureListenLink(tx, workspaceId, next.campaignRecipientId, {
      allowDownload: next.allowDownload,
    });
    const issued = generateListenToken();
    const stored = await storeListenToken(
      workspaceId,
      linkId,
      { hash: issued.hash, issuedAt: now, messageId: next.id },
      tx,
    );
    if (!stored.ok) {
      const code = stored.error === "expired" ? "link_expired" : "link_revoked";
      await failClaimed(tx, workspaceId, next.id, code, now);
      return { kind: "skipped" };
    }

    await tx
      .update(channelAccount)
      .set({ nextSendAt: pickNextSendAt({ settings, sentAt: now, random }) })
      .where(and(eq(channelAccount.workspaceId, workspaceId), eq(channelAccount.id, accountId)));

    return {
      kind: "claimed",
      email: {
        messageId: next.id,
        attempts,
        to: { address: next.toAddress, name: next.name },
        subject: next.subject,
        body: next.body,
        token: issued.token,
        mailingAddress: next.mailingAddress,
        optOutLine: workspaceOptOutLine(next.optOutLine, next.optOutLineEnabled),
        contactId: next.contactId,
        kind: next.kind,
        emailButtons: next.emailButtons,
      },
    };
  });
}

export interface AccountQueue {
  settings: { dailyCap: number; paceMinSeconds: number; paceMaxSeconds: number };
  nextSendAt: Date | null;
  recentSends: Date[];
  /** Every email waiting on the account, any campaign, with when it becomes due. */
  queued: { id: string; dueAt: Date }[];
}

/** What the review step needs to estimate when each email goes out. */
export async function getAccountQueue(
  workspaceId: string,
  accountId: string,
  now: Date = new Date(),
): Promise<AccountQueue | null> {
  const database = db();
  const [account] = await database
    .select({
      nextSendAt: channelAccount.nextSendAt,
      dailyCap: channelAccount.dailyCap,
      paceMinSeconds: channelAccount.paceMinSeconds,
      paceMaxSeconds: channelAccount.paceMaxSeconds,
    })
    .from(channelAccount)
    .where(and(eq(channelAccount.workspaceId, workspaceId), eq(channelAccount.id, accountId)));
  if (!account) return null;
  const [sends, queued] = await Promise.all([
    recentSends(database, workspaceId, accountId, account.dailyCap, now),
    database
      .select({
        id: message.id,
        dueAt:
          sql<Date>`coalesce(${message.sendAfter}, ${message.queuedAt}, ${message.updatedAt})`.mapWith(
            message.queuedAt,
          ),
      })
      .from(message)
      .where(
        and(
          eq(message.workspaceId, workspaceId),
          eq(message.channelAccountId, accountId),
          eq(message.state, "queued"),
        ),
      ),
  ]);
  const { nextSendAt, ...settings } = account;
  return { settings, nextSendAt, recentSends: sends, queued };
}

/** Records what the attempt did, as `resolveAttempt` decided it. */
export async function recordAttempt(
  workspaceId: string,
  accountId: string,
  messageId: string,
  resolution: AttemptResolution,
  now: Date = new Date(),
): Promise<void> {
  await db().transaction(async (tx) => {
    const accountWhere = and(
      eq(channelAccount.workspaceId, workspaceId),
      eq(channelAccount.id, accountId),
    );
    switch (resolution.event) {
      case "deliver": {
        await applyMessageTransition(tx, {
          workspaceId,
          messageId,
          event: "deliver",
          actor: "worker",
          set: { smtpMessageId: resolution.providerMessageId, errorCode: null },
          now,
        });
        await tx.update(channelAccount).set({ lastError: null }).where(accountWhere);
        await markContacted(tx, workspaceId, messageId, now);
        return;
      }
      case "requeue": {
        await applyMessageTransition(tx, {
          workspaceId,
          messageId,
          event: "requeue",
          actor: "worker",
          reason: resolution.code,
          set: { errorCode: resolution.code },
          now,
        });
        await tx
          .update(channelAccount)
          .set({
            nextSendAt: sql`greatest(${channelAccount.nextSendAt}, ${resolution.retryAt.toISOString()}::timestamptz)`,
            lastError: resolution.code,
            ...(resolution.pauseAccount ? { status: "error" as const } : {}),
          })
          .where(accountWhere);
        return;
      }
      case "fail": {
        await failClaimed(tx, workspaceId, messageId, resolution.code, now);
        if (resolution.bounce) {
          await recordBounce(tx, workspaceId, messageId, resolution.bounce, now);
        }
        if (resolution.pauseAccount) {
          await tx
            .update(channelAccount)
            .set({ status: "error", lastError: resolution.code })
            .where(accountWhere);
        }
        return;
      }
    }
  });
}

/** Puts a sending account on hold until the artist fixes its settings. */
export async function pauseAccount(
  workspaceId: string,
  accountId: string,
  code: string,
): Promise<void> {
  await db()
    .update(channelAccount)
    .set({ status: "error", lastError: code })
    .where(and(eq(channelAccount.workspaceId, workspaceId), eq(channelAccount.id, accountId)));
}

async function failClaimed(
  tx: Executor,
  workspaceId: string,
  messageId: string,
  code: string,
  now: Date,
): Promise<void> {
  await applyMessageTransition(tx, {
    workspaceId,
    messageId,
    event: "fail",
    actor: "worker",
    reason: code,
    set: { errorCode: code },
    now,
  });
}

/**
 * A message left in `sending` by a dead attempt may or may not have gone
 * out. It fails with `delivery_unknown` for the artist to check, never
 * sent again on its own.
 */
async function failStuckAttempts(
  tx: Executor,
  workspaceId: string,
  accountId: string,
  now: Date,
): Promise<void> {
  const stuck = await tx
    .select({ id: message.id })
    .from(message)
    .where(
      and(
        eq(message.workspaceId, workspaceId),
        eq(message.channelAccountId, accountId),
        eq(message.state, "sending"),
        lt(message.updatedAt, new Date(now.getTime() - STUCK_SENDING_MS)),
      ),
    )
    // Each one is locked as it fails: in the same order as an erasure.
    .orderBy(asc(message.kind), asc(message.id));
  for (const { id } of stuck) {
    await applyMessageTransition(tx, {
      workspaceId,
      messageId: id,
      event: "recover_stuck",
      actor: "worker",
      set: { errorCode: "delivery_unknown" },
      now,
    });
  }
}

/**
 * Sends that count against the rolling 24-hour cap: delivered ones, and
 * attempts still in flight, which may deliver too.
 */
async function recentSends(
  tx: Executor,
  workspaceId: string,
  accountId: string,
  dailyCap: number,
  now: Date,
): Promise<Date[]> {
  const since = new Date(now.getTime() - DAILY_CAP_WINDOW_MS);
  const [sent, inFlight] = await Promise.all([
    tx
      .select({ at: message.sentAt })
      .from(message)
      .where(
        and(
          eq(message.workspaceId, workspaceId),
          eq(message.channelAccountId, accountId),
          isNotNull(message.sentAt),
          gt(message.sentAt, since),
        ),
      )
      .orderBy(desc(message.sentAt))
      .limit(dailyCap),
    tx
      .select({ at: message.updatedAt })
      .from(message)
      .where(
        and(
          eq(message.workspaceId, workspaceId),
          eq(message.channelAccountId, accountId),
          eq(message.state, "sending"),
        ),
      ),
  ]);
  return [...sent, ...inFlight].flatMap((row) => (row.at ? [row.at] : []));
}

/** The recipient's listening link: created with the first send, reused after. */
export async function ensureListenLink(
  tx: Executor,
  workspaceId: string,
  campaignRecipientId: string,
  defaults: { allowDownload: boolean },
): Promise<string> {
  await tx
    .insert(listenLink)
    .values({ workspaceId, campaignRecipientId, allowDownload: defaults.allowDownload })
    .onConflictDoNothing({ target: listenLink.campaignRecipientId });
  const [link] = await tx
    .select({ id: listenLink.id })
    .from(listenLink)
    .where(
      and(
        eq(listenLink.workspaceId, workspaceId),
        eq(listenLink.campaignRecipientId, campaignRecipientId),
      ),
    );
  if (!link) throw new Error("listen link missing after insert");
  return link.id;
}

/** Sets the contact's last-contacted time when one of their messages went out. */
export async function markContacted(
  tx: Executor,
  workspaceId: string,
  messageId: string,
  now: Date,
): Promise<void> {
  const [row] = await tx
    .select({ contactId: campaignRecipient.contactId })
    .from(message)
    .innerJoin(
      campaignRecipient,
      and(
        eq(campaignRecipient.workspaceId, message.workspaceId),
        eq(campaignRecipient.id, message.campaignRecipientId),
      ),
    )
    .where(and(eq(message.workspaceId, workspaceId), eq(message.id, messageId)));
  if (!row?.contactId) return;
  await tx
    .update(contact)
    .set({ lastContactedAt: now })
    .where(and(eq(contact.workspaceId, workspaceId), eq(contact.id, row.contactId)));
}
