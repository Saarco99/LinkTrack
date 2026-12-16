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
  workspace,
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

const eligibleToDraft = (executor: Executor, now: Date) =>
  and(
    eq(message.kind, "initial"),
    eq(message.state, "sent"),
    isNotNull(message.sentAt),
    gte(message.sentAt, followUpSentAfter(now)),
    isNull(listenLink.firstViewedAt),
    lte(sql`coalesce(${campaignRecipient.followUpAt}, ${defaultDueAt})`, now),
    sql`coalesce(${campaignRecipient.followUpAt}, ${defaultDueAt}) >= ${defaultDueAt}`,
    ne(campaign.status, "cancelled"),
    isNull(campaign.archivedAt),
    sql`not ${hasReply(executor)}`,
    sql`not ${hasFollowUp(executor)}`,
  );

/** Workspaces with due initial messages; the worker then handles each scope separately. */
export async function listWorkspacesWithDueFollowUps(now: Date): Promise<string[]> {
  const rows = await db()
    .selectDistinct({ workspaceId: message.workspaceId })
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
      listenLink,
      and(
        eq(listenLink.workspaceId, campaignRecipient.workspaceId),
        eq(listenLink.campaignRecipientId, campaignRecipient.id),
      ),
    )
    .where(eligibleToDraft(db(), now))
    .orderBy(asc(message.workspaceId));
  return rows.map(({ workspaceId }) => workspaceId);
}

/**
 * Creates unapproved follow-up drafts for eligible recipients in one workspace.
 * The unique message-kind constraint makes overlapping worker runs idempotent.
 */
export async function createDueFollowUpDrafts(
  workspaceId: string,
  input: { bodyTemplate: string; subjectPrefix: string; now: Date },
): Promise<number> {
  return db().transaction(async (tx) => {
    const candidates = await tx
      .select({
        messageId: message.id,
        campaignRecipientId: message.campaignRecipientId,
        channelAccountId: message.channelAccountId,
        toAddress: message.toAddress,
        subject: message.subject,
        name: sql<string>`coalesce(${contact.name}, ${campaignRecipient.displayNameSnapshot}, '')`,
        alias: contact.alias,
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
        listenLink,
        and(
          eq(listenLink.workspaceId, campaignRecipient.workspaceId),
          eq(listenLink.campaignRecipientId, campaignRecipient.id),
        ),
      )
      .leftJoin(
        contact,
        and(
          eq(contact.workspaceId, campaignRecipient.workspaceId),
          eq(contact.id, campaignRecipient.contactId),
        ),
      )
      .where(and(eq(message.workspaceId, workspaceId), eligibleToDraft(tx, input.now)))
      .orderBy(asc(message.sentAt), asc(message.id))
      .limit(500)
      .for("update", { of: message, skipLocked: true });

    let created = 0;
    for (const candidate of candidates) {
      if (
        !candidate.name ||
        !(await checkRecipientContactable(workspaceId, candidate.campaignRecipientId, { tx }))
          .contactable
      ) {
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
      if (!rendered.ok) throw new Error("follow-up draft template could not be rendered");

      const subject =
        candidate.subject === null ? null : followUpSubject(input.subjectPrefix, candidate.subject);
      const [draft] = await tx
        .insert(message)
        .values({
          workspaceId,
          campaignRecipientId: candidate.campaignRecipientId,
          kind: "follow_up",
          channelAccountId: candidate.channelAccountId,
          toAddress: candidate.toAddress,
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
      created += 1;
    }
    return created;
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

/** Saves the artist's workspace-local date/time override for one sent message. */
export async function setFollowUpSchedule(
  workspaceId: string,
  messageId: string,
  localDateTime: string,
  now: Date = new Date(),
): Promise<FollowUpScheduleResult> {
  return db().transaction(async (tx) => {
    const [row] = await tx
      .select({
        kind: message.kind,
        state: message.state,
        sentAt: message.sentAt,
        recipientId: campaignRecipient.id,
        firstViewedAt: listenLink.firstViewedAt,
        timeZone: workspace.timezone,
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
      .innerJoin(workspace, eq(workspace.id, message.workspaceId))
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

    const parsed = parseDateTimeLocal(localDateTime, row.timeZone);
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
 * opened the link or replied to any message, the link is not revoked and the
 * campaign is live. Drafting checks this once; approval and the send job check
 * it again, because the recipient may have answered in between. Contactability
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
