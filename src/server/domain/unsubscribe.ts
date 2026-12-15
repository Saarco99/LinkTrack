import { listenPageUrl, type DeliverableBody } from "./merge-fields";

/*
 * Opt-out links for delivered messages. Both live under the recipient's
 * listening token, and both keep working after the listening link expires or
 * is revoked, so an old email can always be unsubscribed from.
 *
 * - `List-Unsubscribe` names the one-click URL (RFC 8058): mail providers
 *   POST to it when the recipient clicks their own "Unsubscribe" button.
 * - The footer in the body links to the confirmation page, for people and
 *   mail clients that open links instead.
 */

/** The confirmation page linked from the email footer. */
export function optOutPageUrl(appUrl: string, token: string): string {
  return `${listenPageUrl(appUrl, token)}/opt-out`;
}

/** The RFC 8058 one-click target named in `List-Unsubscribe`. */
export function oneClickUnsubscribeUrl(appUrl: string, token: string): string {
  return `${listenPageUrl(appUrl, token)}/unsubscribe`;
}

export const LIST_UNSUBSCRIBE_POST = "List-Unsubscribe=One-Click";

export interface ListUnsubscribeHeaders {
  "List-Unsubscribe": string;
  /** Only with an https URL: RFC 8058 one-click needs HTTPS. */
  "List-Unsubscribe-Post"?: typeof LIST_UNSUBSCRIBE_POST;
}

export type ListUnsubscribeResult =
  | { ok: true; headers: ListUnsubscribeHeaders }
  | { ok: false; error: "invalid_token" | "invalid_app_url" };

// The 22-character base64url listening token (server/crypto/tokens). A header
// gets the real token only: a masked or malformed one would publish a dead link.
const TOKEN = /^[A-Za-z0-9_-]{22}$/;
// Angle brackets, commas and whitespace would end the header's <URI> early or
// inject another header line.
const HEADER_SAFE_URL = /^https?:\/\/[^\s<>,"]+$/;

/**
 * Headers for one delivered email. Gmail and Yahoo require one-click
 * unsubscribe from bulk senders only (PROJECT_CONTEXT §3.3); LinkTrack adds
 * it to every email because it is cheap and protects the sender's reputation.
 * Over plain http (local development) only `List-Unsubscribe` is set.
 */
export function listUnsubscribeHeaders(appUrl: string, token: string): ListUnsubscribeResult {
  if (!TOKEN.test(token)) return { ok: false, error: "invalid_token" };
  const url = oneClickUnsubscribeUrl(appUrl, token);
  if (!HEADER_SAFE_URL.test(url) || !URL.canParse(url)) {
    return { ok: false, error: "invalid_app_url" };
  }
  return {
    ok: true,
    headers: url.startsWith("https://")
      ? { "List-Unsubscribe": `<${url}>`, "List-Unsubscribe-Post": LIST_UNSUBSCRIBE_POST }
      : { "List-Unsubscribe": `<${url}>` },
  };
}

export interface OptOutFooter {
  /** Already translated, such as `optOut.emailFooter`. */
  notice: string;
  /** From `optOutPageUrl`: the real token at delivery, `LISTEN_LINK_MASK` in previews. */
  url: string;
  /** The workspace's `mailing_address`, added when set (CAN-SPAM, PROJECT_CONTEXT §7). */
  mailingAddress: string | null;
}

/**
 * Appends the plain-text opt-out footer: the notice, the link on a line of its
 * own (so mail clients that wrap long lines still find it), then the postal
 * address. A body that holds a live token stays a `DeliverableBody`.
 */
export function appendOptOutFooter(body: DeliverableBody, footer: OptOutFooter): DeliverableBody;
export function appendOptOutFooter(body: string, footer: OptOutFooter): string;
export function appendOptOutFooter(body: string, footer: OptOutFooter): string {
  const addressLines = (footer.mailingAddress ?? "")
    .split(/\r\n?|\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "");
  const footerLines = [footer.notice.trim(), footer.url, ...addressLines];
  return `${body.trimEnd()}\n\n${footerLines.join("\n")}`;
}
