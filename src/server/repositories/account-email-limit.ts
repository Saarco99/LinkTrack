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

/**
 * Counts one more account email for the address and tells whether it may go
 * out. Expired windows are deleted first, so an address whose window has
 * passed starts again at one.
 */
export async function takeAccountEmailAllowance(address: string): Promise<boolean> {
  const { max, windowSeconds } = ACCOUNT_EMAILS_PER_ADDRESS;
  const windowStartedBefore = sql`now() - make_interval(secs => ${windowSeconds})`;
  await db()
    .delete(accountEmailLimit)
    .where(lt(accountEmailLimit.windowStart, windowStartedBefore));
  const [row] = await db()
    .insert(accountEmailLimit)
    .values({ recipientHash: accountEmailRecipientHash(address) })
    .onConflictDoUpdate({
      target: accountEmailLimit.recipientHash,
      set: { count: sql`${accountEmailLimit.count} + 1` },
    })
    .returning({ count: accountEmailLimit.count });
  return (row?.count ?? Number.POSITIVE_INFINITY) <= max;
}
