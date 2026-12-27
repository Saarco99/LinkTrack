import "server-only";
import { and, eq, inArray, or } from "drizzle-orm";
import { campaign, campaignRecipient, message, releaseTrack } from "@/server/db/schema";
import type { MessageState } from "@/server/domain/message-state";
import { findBlockedAddresses, findNotContactable } from "@/server/services/suppression";
import type { Executor } from "./messages";

/** Approved, and not with them yet: one on its way right now would open an empty page too. */
const WAITING: MessageState[] = ["approved", "queued", "awaiting_manual", "sending"];

/**
 * How many people have a message waiting that leads to this track, on its own
 * or on a release, or to this release. Someone with two messages counts once,
 * and someone who may not be messaged any more does not count: theirs never
 * goes out. An address that bounced or a follow-up that is no longer needed
 * is only found at its turn, so the number can be a little too high.
 */
export async function countPeopleWaiting(
  tx: Executor,
  workspaceId: string,
  subject: { trackId: string } | { releaseId: string },
): Promise<number> {
  const leadsThere =
    "releaseId" in subject
      ? eq(campaign.releaseId, subject.releaseId)
      : or(
          eq(campaign.trackId, subject.trackId),
          inArray(
            campaign.releaseId,
            tx
              .select({ id: releaseTrack.releaseId })
              .from(releaseTrack)
              .where(
                and(
                  eq(releaseTrack.workspaceId, workspaceId),
                  eq(releaseTrack.trackId, subject.trackId),
                ),
              ),
          ),
        );
  const rows = await tx
    .select({
      messageId: message.id,
      contactId: campaignRecipient.contactId,
      channel: campaignRecipient.channel,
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
    .innerJoin(
      campaign,
      and(
        eq(campaign.workspaceId, campaignRecipient.workspaceId),
        eq(campaign.id, campaignRecipient.campaignId),
      ),
    )
    .where(and(eq(message.workspaceId, workspaceId), inArray(message.state, WAITING), leadsThere));
  if (rows.length === 0) return 0;
  const blocked = await findNotContactable(
    workspaceId,
    rows.flatMap(({ contactId }) => (contactId ? [contactId] : [])),
    { tx },
  );
  const blockedAddresses = await findBlockedAddresses(workspaceId, rows, { tx });
  return new Set(
    rows.flatMap(({ messageId, contactId }) =>
      contactId === null || blocked.has(contactId) || blockedAddresses.has(messageId)
        ? []
        : [contactId],
    ),
  ).size;
}
