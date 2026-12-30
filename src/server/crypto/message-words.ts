import { createHash } from "node:crypto";

/**
 * A short print of what Review shows of one message: its subject, its text
 * and the address it goes to. Approving sends it back, so words that changed
 * in the meantime are not approved unseen (CLAUDE.md §2.1). Capital letters in
 * an address reach the same mailbox, so they do not count.
 */
export function wordsPrint(message: {
  subject: string | null;
  body: string | null;
  toAddress: string | null;
}): string {
  const words = [message.subject, message.body, message.toAddress?.toLowerCase() ?? null];
  return createHash("sha256").update(JSON.stringify(words)).digest("base64url");
}
