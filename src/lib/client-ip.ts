import { isIP } from "node:net";

/**
 * The client address as seen by the nearest hop. Next.js fills X-Forwarded-For
 * from the socket when no reverse proxy set it, and a reverse proxy appends
 * the address it saw. The last entry is the one a client cannot forge when a
 * proxy sits in front; earlier entries are whatever the client sent.
 */
export function clientIpFrom(headers: Headers): string | null {
  const forwarded = headers.get("x-forwarded-for");
  if (!forwarded) return null;
  const last = forwarded.split(",").at(-1)?.trim() ?? "";
  const address = last.startsWith("::ffff:") ? last.slice("::ffff:".length) : last;
  return isIP(address) ? address : null;
}
