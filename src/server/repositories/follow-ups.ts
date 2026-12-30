import "server-only";
import { and, asc, eq, exists, gte, isNotNull, isNull, lte, ne, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { db } from "@/server/db/client";
import {
  campaign,
  campaignRecipient,
  contact,
  listenLink,
  message,
  messageTransition,
  reply,
} from "@/server/db/schema";
import {
  defaultFollowUpAt,
  FOLLOW_UP_DELAY_DAYS,
  followUpSentAfter,
  followUpSubject,
  latestFollowUpAt,
  parseDateTimeLocal,
} from "@/server/domain/follow-ups";
import { renderForStorage } from "@/server/domain/merge-fields";
import { creationRecord } from "@/server/domain/message-state";
import { checkRecipientContactable } from "@/server/services/suppression";
import { type Executor } from "./messages";

const followUpMessage = alias(message, "follow_up_message");

const hasReply = (executor: Executor) =>
  exists(
    executor
      .select({ one: sql`1` })
      .from(reply)
      .where(and(eq(reply.workspaceId, message.workspaceId), eq(reply.messageId, message.id))),
  );

const hasFollowUp = (executor: Executor) =>
  exists(
    executor
      .select({ one: sql`1` })
      .from(followUpMessage)
      .where(
        and(
          eq(followUpMessage.workspaceId, message.workspaceId),
          eq(followUpMessage.campaignRecipientId, message.campaignRecipientId),
          eq(followUpMessage.kind, "follow_up"),
        ),
      ),
  );

const defaultDueAt = sql`to_timestamp(
  ceil(extract(epoch from ${message.sentAt} + ${FOLLOW_UP_DELAY_DAYS} * interval '1 day') / 60) * 60
)`;

/**
 * Everything SQL can rule out, so recipients that will never get a draft (a
 * bounced email or an address that bounced before, a revoked link, an
 * archived, erased or do-not-contact contact, no name) do not come back on
 * every sweep. Opt-outs are matched by keyed hash, so
 * `checkRecipientContactable` checks them per candidate.
 */
const eligibleToDraft = (executor: Executor, now: Date) =>
  and(
    eq(message.kind, "initial"),
    eq(message.state, "sent"),
    isNull(message.bouncedAt),
    isNotNull(message.sentAt),
    gte(message.sentAt, followUpSentAfter(now)),
    isNull(listenLink.firstViewedAt),
    isNull(listenLink.revokedAt),
    lte(sql`coalesce(${campaignRecipient.followUpAt}, ${defaultDueAt})`, now),
    sql`coalesce(${campaignRecipient.followUpAt}, ${defaultDueAt}) >= ${defaultDueAt}`,
    ne(campaign.status, "cancelled"),
    isNull(campaign.archivedAt),
    // Sample data never gets a follow-up: it is fictional and never sent.
    eq(campaign.isSample, false),
    isNull(contact.archivedAt),
    eq(contact.doNotContact, false),
    eq(contact.isSample, false),
    // Only email is held back by an address that does not exist, or by none.
    sql`not (${campaignRecipient.channel} = 'email'
      and (${contact.emailBouncedAt} is not null or ${contact.email} is null))`,
    sql`btrim(${contact.name}) <> ''`,
    sql`not ${hasReply(executor)}`,
    sql`not ${hasFollowUp(executor)}`,
  );

const recipientOfMessage = and(
  eq(campaignRecipient.workspaceId, message.workspaceId),
  eq(campaignRecipient.id, message.campaignRecipientId),
);
const campaignOfRecipient = and(
  eq(campaign.workspaceId, campaignRecipient.workspaceId),
  eq(campaign.id, campaignRecipient.campaignId),
);
const linkOfRecipient = and(
  eq(listenLink.workspaceId, campaignRecipient.workspaceId),
  eq(listenLink.campaignRecipientId, campaignRecipient.id),
);
const contactOfRecipient = and(
  eq(contact.workspaceId, campaignRecipient.workspaceId),
  eq(contact.id, campaignRecipient.contactId),
);

/** Workspaces with due initial messages; the worker then handles each scope separately. */
export async function listWorkspacesWithDueFollowUps(now: Date): Promise<string[]> {
  const rows = await db()
    .selectDistinct({ workspaceId: message.workspaceId })
    .from(message)
    .innerJoin(campaignRecipient, recipientOfMessage)
    .innerJoin(campaign, campaignOfRecipient)
    .innerJoin(listenLink, linkOfRecipient)
    .innerJoin(contact, contactOfRecipient)
    .where(eligibleToDraft(db(), now))
    .orderBy(asc(message.workspaceId));
  return rows.map(({ workspaceId }) => workspaceId);
}

/** Why a due candidate got no draft. Codes only: they are logged. */
export type FollowUpSkipCode = "not_contactable" | "render_failed";

export interface FollowUpDraftRun {
  created: number;
  skipped: Record<FollowUpSkipCode, number>;
}

interface DraftInput {
  bodyTemplate: string;
  subjectPrefix: string;
  now: Date;
  /** Candidates per transaction; tests make it small. */
  batchSize?: number;
}

/**
 * Creates unapproved follow-up drafts for eligible recipients in one workspace.
 * Candidates are read in batches after the last one seen, so recipients that
 * are skipped (opted out, a name that cannot be rendered) never crowd out the
 * ones behind them. A skipped candidate is counted by code and the others
 * still get their drafts. The unique message-kind constraint makes
 * overlapping worker runs idempotent.
 */
export async function createDueFollowUpDrafts(
  workspaceId: string,
  input: DraftInput,
): Promise<FollowUpDraftRun> {
  const run: FollowUpDraftRun = { created: 0, skipped: { not_contactable: 0, render_failed: 0 } };
  let after: BatchCursor | null = null;
  for (;;) {
    const last = await createDraftBatch(workspaceId, input, after, run);
    if (last === null) return run;
    after = last;
  }
}

/**
 * Where the next batch starts. The send time stays Postgres text, so its
 * microseconds survive the round trip and no candidate is read twice.
 */
interface BatchCursor {
  sentAt: string;
  messageId: string;
}

/** One batch in one transaction; returns where the next batch starts, or null when done. */
async function createDraftBatch(
  workspaceId: string,
  input: DraftInput,
  after: BatchCursor | null,
  run: FollowUpDraftRun,
): Promise<BatchCursor | null> {
  const batchSize = input.batchSize ?? 200;
  return db().transaction(async (tx) => {
    const candidates = await tx
      .select({
        messageId: message.id,
        sentAt: sql<string>`${message.sentAt}::text`,
        campaignRecipientId: message.campaignRecipientId,
        channelAccountId: message.channelAccountId,
        channel: campaignRecipient.channel,
        toAddress: message.toAddress,
        email: contact.email,
        subject: message.subject,
        name: contact.name,
        alias: contact.alias,
      })
      .from(message)
      .innerJoin(campaignRecipient, recipientOfMessage)
      .innerJoin(campaign, campaignOfRecipient)
      .innerJoin(listenLink, linkOfRecipient)
      .innerJoin(contact, contactOfRecipient)
      .where(
        and(
          eq(message.workspaceId, workspaceId),
          eligibleToDraft(tx, input.now),
          after === null
            ? undefined
            : sql`(${message.sentAt}, ${message.id}) > (${after.sentAt}::timestamptz, ${after.messageId}::uuid)`,
        ),
      )
      .orderBy(asc(message.sentAt), asc(message.id))
      .limit(batchSize)
      .for("update", { of: message, skipLocked: true });

    for (const candidate of candidates) {
      const contactability = await checkRecipientContactable(
        workspaceId,
        candidate.campaignRecipientId,
        { tx },
      );
      if (!contactability.contactable) {
        run.skipped.not_contactable += 1;
        continue;
      }

      const rendered = renderForStorage(
        { subject: null, body: input.bodyTemplate },
        {
          recipient: { name: candidate.name, alias: candidate.alias },
          artist: { displayName: "" },
          track: { title: "" },
        },
      );
      if (!rendered.ok) {
        run.skipped.render_failed += 1;
        continue;
      }

      const subject =
        candidate.subject === null ? null : followUpSubject(input.subjectPrefix, candidate.subject);
      const [draft] = await tx
        .insert(message)
        .values({
          workspaceId,
          campaignRecipientId: candidate.campaignRecipientId,
          kind: "follow_up",
          channelAccountId: candidate.channelAccountId,
          // The contact may have been corrected since the first email went out.
          toAddress: candidate.channel === "email" ? candidate.email : candidate.toAddress,
          subject,
          body: rendered.body,
        })
        .onConflictDoNothing({ target: [message.campaignRecipientId, message.kind] })
        .returning({ id: message.id });
      if (!draft) continue;

      const record = creationRecord("worker");
      await tx.insert(messageTransition).values({
        workspaceId,
        messageId: draft.id,
        fromState: record.fromState,
        toState: record.toState,
        actorKind: record.actorKind,
        actorUserId: null,
        reason: record.reason,
        createdAt: input.now,
      });
      run.created += 1;
    }

    const last = candidates.at(-1);
    if (candidates.length < batchSize || !last) return null;
    return { sentAt: last.sentAt, messageId: last.messageId };
  });
}

export type FollowUpScheduleResult =
  | { ok: true }
  | {
      ok: false;
      reason:
        | "not_found"
        | "not_eligible"
        | "not_contactable"
        | "invalid_date_time"
        | "invalid_time_zone"
        | "too_soon"
        | "too_late";
    };

/** Saves the moment the artist picked for one sent message, on the clock they saw it on. */
export async function setFollowUpSchedule(
  workspaceId: string,
  messageId: string,
  picked: { localDateTime: string; timeZone: string },
  now: Date = new Date(),
): Promise<FollowUpScheduleResult> {
  return db().transaction(async (tx) => {
    const [row] = await tx
      .select({
        kind: message.kind,
        state: message.state,
        sentAt: message.sentAt,
        bouncedAt: message.bouncedAt,
        recipientId: campaignRecipient.id,
        firstViewedAt: listenLink.firstViewedAt,
        campaignStatus: campaign.status,
        archivedAt: campaign.archivedAt,
        hasReply: hasReply(tx),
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
      .where(and(eq(message.workspaceId, workspaceId), eq(message.id, messageId)))
      .for("update", { of: message });
    if (!row) return { ok: false, reason: "not_found" };
    if (
      row.kind !== "initial" ||
      row.state !== "sent" ||
      row.sentAt === null ||
      row.bouncedAt !== null ||
      row.sentAt < followUpSentAfter(now) ||
      row.firstViewedAt !== null ||
      row.campaignStatus === "cancelled" ||
      row.archivedAt !== null ||
      row.hasReply ||
      (await hasExistingFollowUp(tx, workspaceId, row.recipientId))
    ) {
      return { ok: false, reason: "not_eligible" };
    }

    const contactability = await checkRecipientContactable(workspaceId, row.recipientId, { tx });
    if (!contactability.contactable) return { ok: false, reason: "not_contactable" };

    const parsed = parseDateTimeLocal(picked.localDateTime, picked.timeZone);
    if (!parsed.ok) return { ok: false, reason: parsed.reason };
    if (parsed.date < defaultFollowUpAt(row.sentAt)) return { ok: false, reason: "too_soon" };
    if (parsed.date > latestFollowUpAt(row.sentAt)) return { ok: false, reason: "too_late" };

    await tx
      .update(campaignRecipient)
      .set({ followUpAt: parsed.date, updatedAt: new Date() })
      .where(
        and(
          eq(campaignRecipient.workspaceId, workspaceId),
          eq(campaignRecipient.id, row.recipientId),
        ),
      );
    return { ok: true };
  });
}

async function hasExistingFollowUp(
  executor: Executor,
  workspaceId: string,
  campaignRecipientId: string,
): Promise<boolean> {
  const [row] = await executor
    .select({ id: followUpMessage.id })
    .from(followUpMessage)
    .where(
      and(
        eq(followUpMessage.workspaceId, workspaceId),
        eq(followUpMessage.campaignRecipientId, campaignRecipientId),
        eq(followUpMessage.kind, "follow_up"),
      ),
    )
    .limit(1);
  return row !== undefined;
}

/**
 * Whether a follow-up to this recipient still makes sense: they have not
 * opened the link or replied to any message, no message to them bounced, the
 * link is not revoked and the campaign is live. Drafting checks this once;
 * approval and the send job check it again, because the recipient may have
 * answered (or a bounce come back) in between. Contactability
 * is checked separately by both callers.
 */
export async function followUpStillWanted(
  executor: Executor,
  workspaceId: string,
  campaignRecipientId: string,
): Promise<boolean> {
  const [row] = await executor
    .select({
      firstViewedAt: listenLink.firstViewedAt,
      revokedAt: listenLink.revokedAt,
      campaignStatus: campaign.status,
      archivedAt: campaign.archivedAt,
      bounced: exists(
        executor
          .select({ one: sql`1` })
          .from(followUpMessage)
          .where(
            and(
              eq(followUpMessage.workspaceId, campaignRecipient.workspaceId),
              eq(followUpMessage.campaignRecipientId, campaignRecipient.id),
              isNotNull(followUpMessage.bouncedAt),
            ),
          ),
      ),
      replied: exists(
        executor
          .select({ one: sql`1` })
          .from(reply)
          .innerJoin(
            followUpMessage,
            and(
              eq(followUpMessage.workspaceId, reply.workspaceId),
              eq(followUpMessage.id, reply.messageId),
            ),
          )
          .where(
            and(
              eq(followUpMessage.workspaceId, campaignRecipient.workspaceId),
              eq(followUpMessage.campaignRecipientId, campaignRecipient.id),
            ),
          ),
      ),
    })
    .from(campaignRecipient)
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
    .where(
      and(
        eq(campaignRecipient.workspaceId, workspaceId),
        eq(campaignRecipient.id, campaignRecipientId),
      ),
    );
  return (
    row !== undefined &&
    row.firstViewedAt === null &&
    row.revokedAt === null &&
    row.campaignStatus !== "cancelled" &&
    row.archivedAt === null &&
    !row.bounced &&
    !row.replied
  );
}

/**
 * Drops the recipient's follow-up while it is still an unapproved draft: once
 * they open the link or reply, the nudge is no longer wanted. Nothing that
 * the artist approved is touched; the send job checks those itself.
 */
export async function discardFollowUpDrafts(
  executor: Executor,
  workspaceId: string,
  campaignRecipientId: string,
): Promise<number> {
  const deleted = await executor
    .delete(message)
    .where(
      and(
        eq(message.workspaceId, workspaceId),
        eq(message.campaignRecipientId, campaignRecipientId),
        eq(message.kind, "follow_up"),
        eq(message.state, "draft"),
      ),
    )
    .returning({ id: message.id });
  return deleted.length;
}
