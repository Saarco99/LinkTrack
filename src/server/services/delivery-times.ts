import "server-only";
import {
  deliverySpread,
  estimateSendTimes,
  planDelivery,
  sendAfterOf,
} from "@/server/domain/morning-delivery";
import type { CampaignRecipientView } from "@/server/repositories/campaigns";
import { getAccountQueue } from "@/server/repositories/sending";

/**
 * About when each email of the campaign goes out: queued ones from their
 * stored time, drafts as if the artist approved them now. Pace and daily
 * cap of the account are counted, including emails of other campaigns
 * that wait on it.
 */
export async function estimateDeliveryTimes(input: {
  workspaceId: string;
  channelAccountId: string;
  deliverInMorning: boolean;
  recipients: readonly CampaignRecipientView[];
  now?: Date;
}): Promise<Map<string, Date>> {
  const now = input.now ?? new Date();
  const drafts = input.recipients
    .filter((recipient) => recipient.channel === "email" && recipient.state === "draft")
    .map((recipient) => ({
      id: recipient.messageId,
      dueAt:
        sendAfterOf(
          planDelivery({
            now,
            channel: recipient.channel,
            deliverInMorning: input.deliverInMorning,
            delayMinutes: recipient.sendDelayMinutes,
            timeZone: recipient.timeZone,
            spread: deliverySpread(recipient.messageId),
          }),
        ) ?? now,
    }));
  const queue = await getAccountQueue(input.workspaceId, input.channelAccountId, now);
  if (!queue) return new Map();
  return estimateSendTimes({
    now,
    settings: queue.settings,
    nextSendAt: queue.nextSendAt,
    recentSends: queue.recentSends,
    // Drafts count as approved now; the estimate sorts by due time like the send job.
    queue: [...queue.queued, ...drafts],
  });
}
