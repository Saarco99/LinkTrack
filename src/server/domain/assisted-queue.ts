import type { DeliveryChannel } from "@/server/db/schema/contacts";
import type { MessageState } from "./message-state";
import {
  normalizeInstagramHandle,
  normalizeSoundCloudUrl,
  normalizeTrackstackInboxUrl,
  storedWhatsAppNumber,
  type Normalized,
} from "./contacts/normalize";
import {
  LISTEN_LINK_MASK,
  listenPageUrl,
  renderForDelivery,
  type MessageKind,
  type DeliverableBody,
} from "./merge-fields";
import { appendOptOutFooter, optOutPageUrl } from "./unsubscribe";

/*
 * The send-by-hand list (PROJECT_CONTEXT §3.1, §3.2, §3.6). SoundCloud and
 * Trackstack have no sending API, Instagram's only answers people who wrote
 * first, WhatsApp forbids automatic messages (§3.6a), and automating their
 * websites would break their terms (CLAUDE.md §2.2), so the artist copies each approved message, opens the recipient's
 * profile, inbox or chat, sends it there and marks it as sent.
 */

export type AssistedChannel = Exclude<DeliveryChannel, "email">;

export function isAssistedChannel(channel: DeliveryChannel): channel is AssistedChannel {
  return channel !== "email";
}

/** The artist still has to send it: a direct message that is not sent or cancelled. */
export function goesByHand(channel: DeliveryChannel, state: MessageState): boolean {
  return (
    isAssistedChannel(channel) &&
    (state === "draft" || state === "approved" || state === "awaiting_manual")
  );
}

// A Record, so a new channel fails the typecheck until it is listed here.
const CHANNEL_ORDER: Record<AssistedChannel, number> = {
  soundcloud: 0,
  trackstack: 1,
  instagram: 2,
  whatsapp: 3,
};

export const ASSISTED_CHANNELS = (Object.keys(CHANNEL_ORDER) as AssistedChannel[]).sort(
  (a, b) => CHANNEL_ORDER[a] - CHANNEL_ORDER[b],
);

/**
 * iPhones and iPads hand a web address to an app only when a link is tapped,
 * not when a page opens it (PROJECT_CONTEXT §3.6). Trackstack is a website.
 */
export function opensByTap(channel: AssistedChannel): boolean {
  return channel !== "trackstack";
}

/** The contact's current address on a channel sent by hand, as stored. */
export function contactAddressOn(
  channel: AssistedChannel,
  contact: {
    soundcloudUrl: string | null;
    trackstackInboxUrl: string | null;
    instagramHandle: string | null;
    whatsappNumber: string | null;
  },
): string | null {
  switch (channel) {
    case "soundcloud":
      return contact.soundcloudUrl;
    case "trackstack":
      return contact.trackstackInboxUrl;
    case "instagram":
      return contact.instagramHandle;
    case "whatsapp":
      return contact.whatsappNumber;
  }
}

// Meta's own short link that opens a chat with an account
// (developers.facebook.com/docs/messenger-platform/instagram/features/ig-me-links,
// read 2026-12-21). Its only input is the normalized username.
const INSTAGRAM_CHAT_ORIGIN = "https://ig.me/m/";

/**
 * WhatsApp's click-to-chat link: the international number without "+"
 * (faq.whatsapp.com/5913398998672934, read 2026-12-25). The link could carry
 * the message too, but the private listening link would then stand in a web
 * address that WhatsApp's servers and the browser's history see (CLAUDE.md
 * §2.3), so the artist pastes it like on the other channels.
 */
function whatsappChatUrl(number: string): string {
  // Mexican numbers are kept without the 1 that WhatsApp's help page asks for.
  return `https://wa.me/${number.slice(1).replace(/^52(\d{10})$/, "521$1")}`;
}

function openableAddress(channel: AssistedChannel, value: string): Normalized<string, string> {
  switch (channel) {
    case "soundcloud":
      return normalizeSoundCloudUrl(value);
    case "trackstack":
      return normalizeTrackstackInboxUrl(value);
    case "instagram": {
      const handle = normalizeInstagramHandle(value);
      return handle.ok ? { ok: true, value: `${INSTAGRAM_CHAT_ORIGIN}${handle.value}` } : handle;
    }
    case "whatsapp": {
      const number = storedWhatsAppNumber(value);
      return number.ok ? { ok: true, value: whatsappChatUrl(number.value) } : number;
    }
  }
}

/**
 * The page "Open profile" goes to: the contact's current SoundCloud profile,
 * Trackstack inbox, Instagram or WhatsApp chat (on a computer the page uses
 * `instagramProfileUrl` for Instagram), else the address the message was written
 * for. Only a URL built from the normalized address on the platform's own
 * https host is returned, so a stored value can never open another site or a
 * `javascript:` URL.
 */
export function assistedProfileUrl(
  channel: AssistedChannel,
  addresses: AssistedAddresses,
): string | null {
  const opened = openedAddress(channel, addresses);
  const normalized = opened === null ? null : openableAddress(channel, opened);
  return normalized?.ok ? normalized.value : null;
}

interface AssistedAddresses {
  current: string | null;
  written: string | null;
}

/** The stored address behind `assistedProfileUrl`: where the message really goes. */
export function openedAddress(
  channel: AssistedChannel,
  { current, written }: AssistedAddresses,
): string | null {
  return (
    [current, written].find(
      (candidate) => candidate !== null && openableAddress(channel, candidate).ok,
    ) ?? null
  );
}

/**
 * The public Instagram profile. Meta says the chat link does not open on
 * Instagram's website, so on a computer the artist goes through the profile
 * and its Message button instead.
 */
export function instagramProfileUrl(handle: string | null): string | null {
  if (!handle) return null;
  const normalized = normalizeInstagramHandle(handle);
  return normalized.ok ? `https://www.instagram.com/${normalized.value}/` : null;
}

/**
 * The chat link opens the Instagram app of a phone or tablet. An iPad's
 * browser may call itself a Mac and then gets the profile, which works
 * everywhere, as does a browser that says nothing.
 */
export function instagramChatOpens(userAgent: string | null): boolean {
  return userAgent !== null && /iPhone|iPad|iPod|Android/i.test(userAgent);
}

/**
 * Instagram cuts direct messages at about 1,000 characters. Meta documents
 * 1,000 bytes for messages its API sends and no figure for messages typed in
 * the app (PROJECT_CONTEXT §3.6), so the review step warns past this length
 * and never blocks.
 */
export const INSTAGRAM_MESSAGE_LIMIT = 1_000;

// base64url of the 16 random bytes in a listening token. A plain number keeps
// node:crypto out of this module; the tests compare it with a real token.
const LISTEN_TOKEN_LENGTH = 22;

/**
 * Characters in a direct message as the recipient gets it. Previews mask the
 * private token, which is longer than the mask, so each mask counts at the
 * length of a real token. Characters, not UTF-16 units: an emoji counts once.
 */
export function directMessageLength(text: string): number {
  const masks = text.split(LISTEN_LINK_MASK).length - 1;
  const maskLength = [...LISTEN_LINK_MASK].length;
  return [...text].length + masks * (LISTEN_TOKEN_LENGTH - maskLength);
}

/** The text is longer than the channel takes in one message. */
export function tooLongForChannel(channel: DeliveryChannel, text: string): boolean {
  return channel === "instagram" && directMessageLength(text) > INSTAGRAM_MESSAGE_LIMIT;
}

export type AssistedTextResult =
  { ok: true; text: DeliverableBody } | { ok: false; error: "invalid_message" };

/**
 * The text the artist pastes: the approved message with the freshly issued
 * listening link, and a short opt-out line pointing to the listening page's
 * own opt-out. No postal address and nothing that tracks: it is a direct
 * message, not an email.
 */
export function renderAssistedText(input: {
  storedBody: string;
  appUrl: string;
  token: string;
  /** Null when the artist turned the opt-out line off. */
  optOutLine: string | null;
  /** The person's catalog line and address, when the catalog goes to them. */
  catalog?: { line: string; url: string } | null;
  kind?: MessageKind;
}): AssistedTextResult {
  const rendered = renderForDelivery(
    input.storedBody,
    listenPageUrl(input.appUrl, input.token),
    input.catalog ?? null,
    input.kind ?? "initial",
  );
  if (!rendered.ok) return { ok: false, error: "invalid_message" };
  return {
    ok: true,
    text: appendOptOutFooter(rendered.body, {
      line: input.optOutLine,
      url: optOutPageUrl(input.appUrl, input.token),
      mailingAddress: null,
    }),
  };
}
