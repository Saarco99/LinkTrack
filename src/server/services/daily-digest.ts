import { logger } from "@/lib/logger";
import {
  canClaimDailyDigest,
  claimDailyDigest,
  finishDailyDigest,
  getDailyDigestActivity,
  listDailyDigestRecipients,
} from "@/server/repositories/daily-digest";
import { dueDigestDay, type DailyDigestDeliveryResult } from "@/server/domain/daily-digest";
import {
  composeDailyDigestEmail,
  sendSystemEmail,
  systemMailEnabled,
} from "@/server/services/system-mail";

const log = logger.child({ component: "daily-digest" });

/**
 * Sends yesterday's first-party totals to the opted-in workspace owners for
 * whom it is past 9:00, each by their own time zone, at most once per owner,
 * workspace and day: each digest is claimed in Postgres before it goes out, so
 * a later, retried or overlapping run skips it, also after the owner changed
 * their time zone.
 */
export async function sendDailyDigests(
  now: Date,
  deps: { send?: typeof sendSystemEmail } = {},
): Promise<DailyDigestDeliveryResult> {
  const result: DailyDigestDeliveryResult = { sent: 0, skipped: 0, failed: 0, retryable: 0 };
  if (!systemMailEnabled()) return result;
  const send = deps.send ?? sendSystemEmail;
  for (const recipient of await listDailyDigestRecipients()) {
    const day = dueDigestDay(now, recipient.timeZone);
    if (day === null) continue;
    const { date, start, end } = day;
    const key = { workspaceId: recipient.workspaceId, userId: recipient.userId, date };
    // Most runs come after the digest went out: those need no counting.
    if (!(await canClaimDailyDigest(key))) {
      result.skipped += 1;
      continue;
    }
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
