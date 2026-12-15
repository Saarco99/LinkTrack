import "server-only";
import { eq } from "drizzle-orm";
import { hashListenToken, isListenTokenFormat, listenTokenMatches } from "@/server/crypto/tokens";
import { db } from "@/server/db/client";
import { listenLink } from "@/server/db/schema";
import { getArtistProfile } from "@/server/repositories/artist-profile";
import { recordRecipientOptOut, type SuppressionOptions } from "./suppression";

/*
 * Opt-outs keyed by the recipient's listening token (`/l/{token}/opt-out`,
 * `/l/{token}/unsubscribe`). Unlike the listening page, they keep working
 * after the link expires or is revoked: an old email must stay unsubscribable.
 * The token is the recipient's only credential, and none of these functions
 * tell the caller whether it was valid.
 */

export type RecipientOptOutSource = "unsubscribe_link" | "listening_page";

interface TokenLink {
  workspaceId: string;
  campaignRecipientId: string;
  expiresAt: Date | null;
  revokedAt: Date | null;
}

/** Finds a link whatever its state: expired and revoked links included. */
async function findLinkByToken(token: string): Promise<TokenLink | null> {
  if (!isListenTokenFormat(token)) return null;
  const [row] = await db()
    .select({
      workspaceId: listenLink.workspaceId,
      campaignRecipientId: listenLink.campaignRecipientId,
      tokenHash: listenLink.tokenHash,
      expiresAt: listenLink.expiresAt,
      revokedAt: listenLink.revokedAt,
    })
    .from(listenLink)
    .where(eq(listenLink.tokenHash, hashListenToken(token)));
  // The unique index finds the row; the final check is the constant-time
  // comparison CLAUDE.md §6 asks for whenever a token is checked.
  if (!row?.tokenHash || !listenTokenMatches(token, row.tokenHash)) return null;
  return row;
}

/**
 * Records the recipient's opt-out on every channel. Unknown tokens and erased
 * contacts are ignored without a trace, so callers answer every token alike.
 */
export async function optOutByListenToken(
  token: string,
  source: RecipientOptOutSource,
  options: SuppressionOptions = {},
): Promise<void> {
  const link = await findLinkByToken(token);
  if (!link) return;
  await recordRecipientOptOut(link.workspaceId, link.campaignRecipientId, source, options);
}

/**
 * The artist's name for the confirmation page, only while the listening link
 * is open. An expired, revoked or unknown token gets null, so those three look
 * the same (CLAUDE.md §10) and a closed link reveals no more than the
 * listening page does.
 */
export async function optOutSenderName(token: string, now = new Date()): Promise<string | null> {
  const link = await findLinkByToken(token);
  if (!link || link.revokedAt !== null || (link.expiresAt !== null && link.expiresAt <= now)) {
    return null;
  }
  return (await getArtistProfile(link.workspaceId))?.displayName ?? null;
}
