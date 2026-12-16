import { logger } from "@/lib/logger";
import {
  getDailyDigestActivity,
  listDailyDigestRecipients,
} from "@/server/repositories/daily-digest";
import { previousUtcDay, type DailyDigestDeliveryResult } from "@/server/domain/daily-digest";
import {
  composeDailyDigestEmail,
  sendSystemEmail,
  systemMailEnabled,
} from "@/server/services/system-mail";

const log = logger.child({ component: "daily-digest" });

/** Sends the previous UTC day's first-party totals to opted-in workspace owners. */
export async function sendDailyDigests(now: Date): Promise<DailyDigestDeliveryResult> {
  if (!systemMailEnabled()) return { sent: 0, failed: 0 };
  const { date, start, end } = previousUtcDay(now);
  const recipients = await listDailyDigestRecipients();
  const digestData = await Promise.all(
    recipients.map(async (recipient) => ({
      recipient,
      activity: await getDailyDigestActivity(recipient.workspaceId, start, end),
    })),
  );
  const result = { sent: 0, failed: 0 };
  for (const { recipient, activity } of digestData) {
    const email = composeDailyDigestEmail({ name: recipient.name, date, ...activity });
    const accepted = await sendSystemEmail(
      { address: recipient.email, name: recipient.name },
      email,
      "dailyDigest",
    );
    if (accepted) {
      log.info("daily digest sent", { workspaceId: recipient.workspaceId, date });
      result.sent += 1;
    } else {
      log.warn("daily digest was not accepted", { workspaceId: recipient.workspaceId, date });
      result.failed += 1;
    }
  }
  return result;
}
