import { logger } from "@/lib/logger";
import {
  claimDailyDigest,
  finishDailyDigest,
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

/**
 * Sends the previous UTC day's first-party totals to opted-in workspace
 * owners, at most once per owner, workspace and day: each digest is claimed
 * in Postgres before it goes out, so a retried or overlapping run skips it.
 */
export async function sendDailyDigests(
  now: Date,
  deps: { send?: typeof sendSystemEmail } = {},
): Promise<DailyDigestDeliveryResult> {
  const result: DailyDigestDeliveryResult = { sent: 0, skipped: 0, failed: 0, retryable: 0 };
  if (!systemMailEnabled()) return result;
  const send = deps.send ?? sendSystemEmail;
  const { date, start, end } = previousUtcDay(now);
  for (const recipient of await listDailyDigestRecipients()) {
    const key = { workspaceId: recipient.workspaceId, userId: recipient.userId, date };
    // Counted before the claim: a failed query must not leave a claim behind.
    const activity = await getDailyDigestActivity(recipient.workspaceId, start, end);
    if (!(await claimDailyDigest(key))) {
      result.skipped += 1;
      continue;
    }
    const outcome = await send(
      { address: recipient.email, name: recipient.name },
      composeDailyDigestEmail({ name: recipient.name, date, ...activity }),
      "dailyDigest",
    );
    const context = { workspaceId: recipient.workspaceId, date };
    switch (outcome.kind) {
      case "sent":
        await finishDailyDigest(key, { status: "sent" });
        log.info("daily digest sent", context);
        result.sent += 1;
        break;
      case "disabled":
        // The mailer went away mid-run: release the claim for a later run.
        await finishDailyDigest(key, { status: "failed", failureCode: "disabled" });
        result.retryable += 1;
        break;
      case "not_sent":
        await finishDailyDigest(key, {
          status: outcome.retryable ? "failed" : "rejected",
          failureCode: outcome.code,
        });
        log.warn("daily digest was not sent", { ...context, code: outcome.code });
        if (outcome.retryable) result.retryable += 1;
        else result.failed += 1;
        break;
      case "unknown":
        await finishDailyDigest(key, { status: "unknown", failureCode: outcome.code });
        log.warn("daily digest may not have arrived", { ...context, code: outcome.code });
        result.failed += 1;
        break;
    }
  }
  return result;
}
