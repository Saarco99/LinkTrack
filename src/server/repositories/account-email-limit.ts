import "server-only";
import { lt, sql } from "drizzle-orm";
import { blindIndex } from "@/server/crypto/blind-index";
import { db } from "@/server/db/client";
import { accountEmailLimit } from "@/server/db/schema";

/**
 * Account emails one address may receive per window. Enough for a sign-up,
 * a resend and a password reset, too few to flood an inbox; the per-IP auth
 * rate limits do not stop requests spread across many client addresses.
 */
export const ACCOUNT_EMAILS_PER_ADDRESS = { max: 5, windowSeconds: 60 * 60 } as const;

/** The stored key: a keyed hash of the normalized address, never the address. */
export function accountEmailRecipientHash(address: string): string {
  return blindIndex("account-email", address.trim().toLowerCase());
}

/** Test alerts an admin may send themselves per hour: enough to fix a mailer. */
export const TEST_ALERTS_PER_ADMIN = 5;

/** Counted apart from account emails, so testing never blocks a password reset. */
export function takeTestAlertAllowance(userId: string): Promise<boolean> {
  return takeAllowance(`test-alert:${userId}`, TEST_ALERTS_PER_ADMIN);
}

/**
 * Counts one more account email for the address and tells whether it may go
 * out. Expired windows are deleted first, so an address whose window has
 * passed starts again at one.
 */
export function takeAccountEmailAllowance(address: string): Promise<boolean> {
  return takeAllowance(address, ACCOUNT_EMAILS_PER_ADDRESS.max);
}

async function takeAllowance(recipient: string, max: number): Promise<boolean> {
  const { windowSeconds } = ACCOUNT_EMAILS_PER_ADDRESS;
  const windowStartedBefore = sql`now() - make_interval(secs => ${windowSeconds})`;
  await db()
    .delete(accountEmailLimit)
    .where(lt(accountEmailLimit.windowStart, windowStartedBefore));
  const [row] = await db()
    .insert(accountEmailLimit)
    .values({ recipientHash: accountEmailRecipientHash(recipient) })
    .onConflictDoUpdate({
      target: accountEmailLimit.recipientHash,
      set: { count: sql`${accountEmailLimit.count} + 1` },
    })
    .returning({ count: accountEmailLimit.count });
  return (row?.count ?? Number.POSITIVE_INFINITY) <= max;
}
