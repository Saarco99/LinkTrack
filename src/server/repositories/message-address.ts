import "server-only";
import { and, asc, eq, exists, inArray, sql } from "drizzle-orm";
import { inGroups } from "@/server/db/groups";
import { campaignRecipient, message, messageTransition } from "@/server/db/schema";
import { ADDRESS_CHANGED, type MessageState } from "@/server/domain/message-state";
import { applyMessageTransitions, type Executor } from "./messages";

const NOT_LEFT_YET: readonly MessageState[] = ["draft", "approved", "queued"];

/** An email to a contact that has not left yet. */
export interface WaitingEmail {
  id: string;
  campaignRecipientId: string;
  state: MessageState;
  toAddress: string | null;
}

/**
 * The contacts' emails that have not left yet, locked. Call it before the
 * contacts are locked: an erasure and a bounce take a message first too. The
 * sent ones are locked as well, in the order of an erasure, because a bounce
 * holds the first email while it deletes the draft of a follow-up.
 */
export async function lockWaitingEmails(
  tx: Executor,
  workspaceId: string,
  contactIds: readonly string[],
): Promise<WaitingEmail[]> {
  const emails = await tx
    .select({
      id: message.id,
      campaignRecipientId: message.campaignRecipientId,
      state: message.state,
      toAddress: message.toAddress,
    })
    .from(message)
    .innerJoin(
      campaignRecipient,
      and(
        eq(campaignRecipient.workspaceId, message.workspaceId),
        eq(campaignRecipient.id, message.campaignRecipientId),
      ),
    )
    .where(
      and(
        eq(message.workspaceId, workspaceId),
        inArray(campaignRecipient.contactId, [...contactIds]),
        eq(campaignRecipient.channel, "email"),
      ),
    )
    .orderBy(asc(message.kind), asc(message.id))
    .for("update", { of: message });
  return emails.filter((email) => NOT_LEFT_YET.includes(email.state));
}

/**
 * Writes the contact's address of today on their emails that have not left.
 * One that was approved goes back to draft: the artist approved it for
 * another address (CLAUDE.md §2.1). An address that an earlier, uncertain try
 * may have reached stays on record, so an opt-out from there still counts.
 * Returns how many need a new approval.
 */
export async function moveWaitingEmails(
  tx: Executor,
  workspaceId: string,
  emails: readonly WaitingEmail[],
  address: string | null,
  by: { actor: "user"; actorUserId: string } | { actor: "worker"; now: Date },
): Promise<number> {
  const moving = emails.filter((email) => email.toAddress !== address);
  const mayHaveArrived = exists(
    tx
      .select({ id: messageTransition.id })
      .from(messageTransition)
      .where(
        and(
          eq(messageTransition.workspaceId, message.workspaceId),
          eq(messageTransition.messageId, message.id),
          eq(messageTransition.reason, "delivery_unknown"),
        ),
      ),
  );
  for (const group of inGroups(moving)) {
    await tx
      .update(message)
      .set({
        toAddress: address,
        openedAddresses: sql`case when ${message.toAddress} is not null and ${mayHaveArrived}
          then array_append(coalesce(${message.openedAddresses}, '{}'), ${message.toAddress})
          else ${message.openedAddresses} end`,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(message.workspaceId, workspaceId),
          inArray(
            message.id,
            group.map((email) => email.id),
          ),
        ),
      );
  }
  // Capital letters make no other address, so the approval stands.
  const elsewhere = moving.filter(
    (email) => email.state !== "draft" && email.toAddress?.toLowerCase() !== address?.toLowerCase(),
  );
  const held = await applyMessageTransitions(tx, {
    workspaceId,
    messageIds: elsewhere.map((email) => email.id),
    event: "hold_for_address",
    set: { errorCode: ADDRESS_CHANGED },
    ...by,
  });
  return held.size;
}
