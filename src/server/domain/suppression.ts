import type { DeliveryChannel, SuppressionChannel } from "@/server/db/schema/contacts";
import {
  normalizeEmail,
  normalizeInstagramHandle,
  normalizeSoundCloudUrl,
  normalizeTrackstackInboxUrl,
  storedWhatsAppNumber,
  whatsAppMatchKey,
} from "./contacts/normalize";
import { deliveryModeOf } from "./message-state";

/**
 * What the suppression blind index is computed over. The workspace and channel
 * are part of it, so the same address gives unrelated indexes in two
 * workspaces and a database dump cannot link them.
 */
export function suppressionIndexInput(input: {
  workspaceId: string;
  channel: SuppressionChannel;
  value: string;
}): string {
  return [input.workspaceId, input.channel, input.value].join("\u001f");
}

/** One normalized identifier an opt-out is recorded against and matched on. */
export interface SuppressionIdentifier {
  channel: SuppressionChannel;
  value: string;
}

/** The `contact` columns that hold identifiers, all stored in normalized form. */
export interface ContactIdentifierColumns {
  emailNormalized: string | null;
  soundcloudUrlNormalized: string | null;
  trackstackInboxUrl: string | null;
  instagramHandle: string | null;
  whatsappNumber: string | null;
}

/**
 * Every identifier known for a contact. An opt-out covers all of them, so a
 * recipient who unsubscribes from an email is not messaged on SoundCloud,
 * Trackstack, Instagram or WhatsApp either (CLAUDE.md §2.4).
 */
export function contactSuppressionIdentifiers(
  contact: ContactIdentifierColumns,
): SuppressionIdentifier[] {
  const candidates: [SuppressionChannel, string | null][] = [
    ["email", contact.emailNormalized],
    ["soundcloud", contact.soundcloudUrlNormalized],
    ["trackstack", contact.trackstackInboxUrl],
    ["instagram", contact.instagramHandle],
    ["whatsapp", contact.whatsappNumber && whatsAppMatchKey(contact.whatsappNumber)],
  ];
  return candidates.flatMap(([channel, value]) => (value ? [{ channel, value }] : []));
}

/**
 * The identifier a message was delivered to. It can differ from the contact's
 * current one when the artist edited the contact after sending, and the person
 * who opts out is the one at the delivered address. Null when the address does
 * not normalize: nothing can be delivered there, so there is nothing to match.
 */
export function deliveredIdentifier(
  channel: DeliveryChannel,
  address: string,
): SuppressionIdentifier | null {
  switch (channel) {
    case "email": {
      const result = normalizeEmail(address);
      return result.ok ? { channel, value: result.value.normalized } : null;
    }
    case "soundcloud": {
      const result = normalizeSoundCloudUrl(address);
      return result.ok ? { channel, value: result.value } : null;
    }
    case "trackstack": {
      const result = normalizeTrackstackInboxUrl(address);
      return result.ok ? { channel, value: result.value } : null;
    }
    case "instagram": {
      const result = normalizeInstagramHandle(address);
      return result.ok ? { channel, value: result.value } : null;
    }
    case "whatsapp": {
      const result = storedWhatsAppNumber(address);
      return result.ok ? { channel, value: whatsAppMatchKey(result.value) } : null;
    }
  }
}

/**
 * Where a message went, as far as the message itself knows. An email goes to
 * the address written on it, and an earlier try may have reached another one. An assisted message goes to the profile the
 * artist opened, whatever is written on it, and nowhere before that.
 */
export function deliveredIdentifiers(
  channel: DeliveryChannel,
  written: { toAddress: string | null; openedAddresses: readonly string[] | null },
): SuppressionIdentifier[] {
  const earlier = written.openedAddresses ?? [];
  const addresses =
    deliveryModeOf(channel) === "assisted" ? earlier : [written.toAddress, ...earlier];
  return addresses.flatMap((address) => {
    const identifier = address === null ? null : deliveredIdentifier(channel, address);
    return identifier ? [identifier] : [];
  });
}

/**
 * Whether an identifier belongs to one contact only. The database keeps email
 * addresses and SoundCloud profiles unique in a workspace; a Trackstack inbox,
 * Instagram account or WhatsApp number can be a label's, shared by several contacts.
 */
export function isUniqueToContact({ channel }: SuppressionIdentifier): boolean {
  return channel === "email" || channel === "soundcloud";
}

/** An address that a message with this listening link in it was delivered to. */
export interface DeliveredAddress {
  listenLinkId: string;
  identifier: SuppressionIdentifier;
}

/**
 * What an opt-out from each delivered link has to cover once the contact is
 * erased: what it covers while they exist (the link's own delivered addresses,
 * and the contact's identifiers), less every identifier nothing was delivered
 * to. An address delivered with another link that is no longer the contact's
 * is left out: it may be someone else's.
 */
export function addressesByLink(
  delivered: readonly DeliveredAddress[],
  current: readonly SuppressionIdentifier[],
): DeliveredAddress[] {
  const own = new Set(current.map(identifierKey));
  const shared = delivered
    .map(({ identifier }) => identifier)
    .filter((identifier) => own.has(identifierKey(identifier)));
  return [...new Set(delivered.map(({ listenLinkId }) => listenLinkId))].flatMap((listenLinkId) =>
    uniqueIdentifiers([
      ...delivered
        .filter((row) => row.listenLinkId === listenLinkId)
        .map(({ identifier }) => identifier),
      ...shared,
    ]).map((identifier) => ({ listenLinkId, identifier })),
  );
}

/**
 * The same for the person's catalog page. Any of their messages may have
 * carried any of its links, so an opt-out from each covers every address the
 * messages went to, also one that is no longer the contact's.
 */
export function addressesForCatalog(
  delivered: readonly DeliveredAddress[],
  catalogTokenHashes: readonly string[],
): { catalogTokenHash: string; identifier: SuppressionIdentifier }[] {
  const identifiers = uniqueIdentifiers(delivered.map(({ identifier }) => identifier));
  return catalogTokenHashes.flatMap((catalogTokenHash) =>
    identifiers.map((identifier) => ({ catalogTokenHash, identifier })),
  );
}

/** One string per channel and value, for looking identifiers up in a map or a set. */
export function identifierKey({ channel, value }: SuppressionIdentifier): string {
  return `${channel}\u001f${value}`;
}

/** Drops repeats, keeping the first of each channel and value. */
export function uniqueIdentifiers(
  identifiers: readonly SuppressionIdentifier[],
): SuppressionIdentifier[] {
  const seen = new Set<string>();
  return identifiers.filter((identifier) => {
    const key = identifierKey(identifier);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
