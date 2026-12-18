import type { DeliveryChannel } from "@/server/db/schema/contacts";
import { normalizeSoundCloudUrl, normalizeTrackstackInboxUrl } from "./contacts/normalize";
import { listenPageUrl, renderForDelivery, type DeliverableBody } from "./merge-fields";
import { appendOptOutFooter, optOutPageUrl } from "./unsubscribe";

/*
 * The send-by-hand list (PROJECT_CONTEXT §3.1, §3.2). SoundCloud and
 * Trackstack have no sending API, and automating their websites would break
 * their terms (CLAUDE.md §2.2), so the artist copies each approved message,
 * opens the recipient's profile or inbox, sends it there and marks it as sent.
 */

export type AssistedChannel = Exclude<DeliveryChannel, "email">;

export function isAssistedChannel(channel: DeliveryChannel): channel is AssistedChannel {
  return channel !== "email";
}

/**
 * The page "Open profile" goes to: the contact's current SoundCloud profile or
 * Trackstack inbox, else the address the message was written for. Only a URL
 * that normalizes to the platform's own https address is returned, so a stored
 * value can never open another site or a `javascript:` URL.
 */
export function assistedProfileUrl(
  channel: AssistedChannel,
  addresses: { current: string | null; written: string | null },
): string | null {
  for (const candidate of [addresses.current, addresses.written]) {
    if (!candidate) continue;
    const normalized =
      channel === "soundcloud"
        ? normalizeSoundCloudUrl(candidate)
        : normalizeTrackstackInboxUrl(candidate);
    if (normalized.ok) return normalized.value;
  }
  return null;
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
}): AssistedTextResult {
  const rendered = renderForDelivery(input.storedBody, listenPageUrl(input.appUrl, input.token));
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
