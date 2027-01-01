import "server-only";
import { hashListenToken, isListenTokenFormat, listenTokenMatches } from "@/server/crypto/tokens";
import { db } from "@/server/db/client";
import { getArtistProfile } from "@/server/repositories/artist-profile";
import { findCatalogTokenOwner } from "@/server/repositories/catalog";
import { addressesReached } from "@/server/repositories/contacts";
import { findListenLinkByTokenHash } from "@/server/repositories/listen-links";
import { linkIdOfSentKey } from "@/server/domain/sent-to-you";
import { openCatalogLink } from "./catalog";
import { findErasedCatalogLink } from "./erased-addresses";
import { findSentLink, openSentLink } from "./sent-to-you";
import {
  hasRecipientOptedOut,
  recordErasedCatalogOptOut,
  recordOptOut,
  recordRecipientOptOut,
  type SuppressionOptions,
} from "./suppression";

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

/**
 * Finds a link by any token ever issued for it, whatever its state, or by the
 * key that stands in its place for the signed-in person it was sent to.
 */
async function findLinkByToken(token: string): Promise<TokenLink | null> {
  if (linkIdOfSentKey(token)) return findSentLink(token);
  if (!isListenTokenFormat(token)) return null;
  const link = await findListenLinkByTokenHash(hashListenToken(token));
  // The unique index finds the row; the final check is the constant-time
  // comparison CLAUDE.md §6 asks for whenever a token is checked.
  if (!link || !listenTokenMatches(token, link.tokenHash)) return null;
  return link;
}

/**
 * Records the recipient's opt-out on every channel. Unknown tokens are ignored
 * without a trace, and callers answer every token alike.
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
 * listening page does. A key of "Sent to you" closes with their opt-out as well.
 */
export async function optOutSenderName(token: string, now = new Date()): Promise<string | null> {
  const link = await (linkIdOfSentKey(token) ? openSentLink(token, now) : findLinkByToken(token));
  if (!link || link.revokedAt !== null || (link.expiresAt !== null && link.expiresAt <= now)) {
    return null;
  }
  return (await getArtistProfile(link.workspaceId))?.displayName ?? null;
}

/**
 * Whether the person this link belongs to asked not to be contacted, so their
 * page can say that it worked. Only their own choice counts: when someone who
 * shares an address with them opted out, nothing goes to them either, but
 * their page must not tell. Only for a page that is already open to them.
 */
export async function hasOptedOut(token: string): Promise<boolean> {
  const link = await findLinkByToken(token);
  return link !== null && hasRecipientOptedOut(link.workspaceId, link.campaignRecipientId);
}

/**
 * The same opt-out from a catalog page (`/c/{token}/opt-out`). It works while
 * the catalog is turned off or ended too, from a link that was replaced, and
 * after the contact was merged or erased. Unknown tokens are ignored without a
 * trace.
 */
export async function optOutByCatalogToken(
  token: string,
  options: SuppressionOptions = {},
): Promise<void> {
  if (!isListenTokenFormat(token)) return;
  const tokenHash = hashListenToken(token);
  for (;;) {
    const owner = await findCatalogTokenOwner(tokenHash);
    if (!owner?.tokenHash || !listenTokenMatches(token, owner.tokenHash)) break;
    const recorded = await recordOptOut(
      owner.workspaceId,
      owner.contactId,
      { source: "listening_page", actor: { kind: "recipient" } },
      options,
      // Any message of theirs may have led to this page, also at an earlier address.
      (tx) => addressesReached(tx, owner.workspaceId, owner.contactId),
    );
    if (recorded.ok || recorded.error !== "not_found") return;
    // Merged or erased while this waited for them: the token now says where
    // they went, so look again.
  }
  const erased = await findErasedCatalogLink(db(), tokenHash);
  if (!erased?.tokenHash || !listenTokenMatches(token, erased.tokenHash)) return;
  await recordErasedCatalogOptOut(erased.workspaceId, erased.tokenHash);
}

/** The artist's name for the catalog's confirmation page, only while the catalog is open. */
export async function catalogOptOutSenderName(token: string): Promise<string | null> {
  const link = await openCatalogLink(token);
  return link && ((await getArtistProfile(link.workspaceId))?.displayName ?? null);
}
