import "server-only";
import { and, desc, eq, gt, isNull, lte, sql, type SQL } from "drizzle-orm";
import { db } from "@/server/db/client";
import { campaignRecipient, contact, message } from "@/server/db/schema";
import type { Bounce } from "@/server/domain/bounces";
import { discardFollowUpDrafts } from "./follow-ups";
import type { Executor } from "./messages";

/**
 * Whether an email message goes to the contact's address while that address
 * is flagged as not existing (an earlier hard bounce). The query must join
 * `message`, `campaignRecipient` and (left) `contact`. A changed address
 * clears the flag, so only the address that bounced is held back.
 */
export function addressBounced(): SQL<boolean> {
  return sql<boolean>`coalesce(
    ${campaignRecipient.channel} = 'email'
      and ${contact.emailBouncedAt} is not null
      and ${contact.emailNormalized} = lower(${message.toAddress}),
    false
  )`;
}

/**
 * Records a hard bounce on a message, apart from its send state (ADR-0003
 * §4). A message bounces once: a second report for it changes nothing. An
 * unknown address also flags the contact, as long as the contact still has
 * that address, so later campaigns can warn. A follow-up drafted for them is
 * dropped: it would bounce too. Returns whether the bounce was new.
 */
export async function recordBounce(
  executor: Executor,
  workspaceId: string,
  messageId: string,
  bounce: Bounce,
  bouncedAt: Date,
): Promise<boolean> {
  const [bounced] = await executor
    .update(message)
    .set({
      bouncedAt,
      bounceReason: bounce.reason,
      bounceStatus: bounce.status,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(message.workspaceId, workspaceId),
        eq(message.id, messageId),
        isNull(message.bouncedAt),
      ),
    )
    .returning({
      campaignRecipientId: message.campaignRecipientId,
      toAddress: message.toAddress,
    });
  if (!bounced) return false;

  if (bounce.reason === "address_unknown" && bounced.toAddress) {
    const [recipient] = await executor
      .select({ contactId: campaignRecipient.contactId })
      .from(campaignRecipient)
      .where(
        and(
          eq(campaignRecipient.workspaceId, workspaceId),
          eq(campaignRecipient.id, bounced.campaignRecipientId),
        ),
      );
    if (recipient?.contactId) {
      await executor
        .update(contact)
        .set({
          emailBouncedAt: sql`greatest(${contact.emailBouncedAt}, ${bouncedAt.toISOString()}::timestamptz)`,
        })
        .where(
          and(
            eq(contact.workspaceId, workspaceId),
            eq(contact.id, recipient.contactId),
            eq(contact.emailNormalized, bounced.toAddress.toLowerCase()),
          ),
        );
    }
  }
  await discardFollowUpDrafts(executor, workspaceId, bounced.campaignRecipientId);
  return true;
}

/** Records a bounce report that came back after the message was delivered. */
export async function saveDetectedBounce(
  workspaceId: string,
  input: { messageId: string; bounce: Bounce; bouncedAt: Date },
): Promise<boolean> {
  return db().transaction((tx) =>
    recordBounce(tx, workspaceId, input.messageId, input.bounce, input.bouncedAt),
  );
}

/**
 * The one message this account delivered to `address` in the window before
 * the report arrived, for a report that names the address but not the
 * Message-ID. Null when there is none or more than one: a guess could mark
 * the wrong campaign.
 */
export async function findOnlySentTo(
  workspaceId: string,
  accountId: string,
  address: string,
  window: { from: Date; to: Date },
): Promise<string | null> {
  const rows = await db()
    .select({ id: message.id })
    .from(message)
    .where(
      and(
        eq(message.workspaceId, workspaceId),
        eq(message.channelAccountId, accountId),
        eq(message.state, "sent"),
        eq(sql`lower(${message.toAddress})`, address.toLowerCase()),
        gt(message.sentAt, window.from),
        lte(message.sentAt, window.to),
      ),
    )
    .orderBy(desc(message.sentAt))
    .limit(2);
  return rows.length === 1 ? (rows[0]?.id ?? null) : null;
}
