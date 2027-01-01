import type { RecipientChannel } from "./campaigns";
import {
  LISTEN_LINK_MASK,
  renderForStorage,
  renderPreview,
  type CatalogInMessage,
  type MergeData,
  type MessageKind,
  type MessageTemplate,
  type StorageRenderResult,
} from "./merge-fields";
import { bodyFor, type MessageValues } from "./message-compose";
import type { MessageState } from "./message-state";
import { appendOptOutFooter, optOutPageUrl } from "./unsubscribe";

/*
 * What a recipient will get, for the artist to read before approving. Both the
 * composer's live preview and the review step use this module, and it uses the
 * functions that write and deliver the real message, so the three cannot
 * differ in anything but the masked token.
 */

/** SoundCloud, Trackstack, Instagram and WhatsApp messages have no subject line. */
export function templateForChannel(
  channel: RecipientChannel,
  template: MessageValues,
): MessageTemplate {
  return {
    subject: channel === "email" ? template.subject : null,
    body: bodyFor(template, channel),
  };
}

export interface PreviewSettings {
  appUrl: string;
  /** The workspace's opt-out wording, or null when the artist turned it off. */
  optOutLine: string | null;
  mailingAddress: string | null;
}

/** A saved body with masked links and the footer it is delivered with; null if it is damaged. */
export function previewStoredBody(
  storedBody: string,
  channel: RecipientChannel,
  settings: PreviewSettings,
  /** The person's catalog line, when the catalog goes to them (Pro and Max). */
  catalog: CatalogInMessage = null,
  kind: MessageKind = "initial",
): string | null {
  const preview = renderPreview(storedBody, settings.appUrl, catalog, kind);
  if (!preview.ok) return null;
  return appendOptOutFooter(preview.body, {
    line: settings.optOutLine,
    url: optOutPageUrl(settings.appUrl, LISTEN_LINK_MASK),
    // Direct messages get the opt-out line without the postal address.
    mailingAddress: channel === "email" ? settings.mailingAddress : null,
  });
}

export type MessagePreview =
  { ok: true; subject: string | null; body: string } | Exclude<StorageRenderResult, { ok: true }>;

/** The message saving this text would write for one recipient, or why it cannot be written. */
export function previewMessage(
  template: MessageValues,
  channel: RecipientChannel,
  data: MergeData,
  settings: PreviewSettings,
  catalog: CatalogInMessage = null,
): MessagePreview {
  const stored = renderForStorage(templateForChannel(channel, template), data);
  if (!stored.ok) return stored;
  const body = previewStoredBody(stored.body, channel, settings, catalog);
  if (body === null) throw new Error("a freshly rendered message has no preview");
  return { ok: true, subject: stored.subject, body };
}

/** Why saving the shared message leaves a recipient's message as it is. */
export type KeptReason =
  /** The artist wrote this person their own text. */
  | "personal"
  /** Approved, and waiting to go out or going out now. */
  | "approved"
  | "sent"
  /** Failed or cancelled: it keeps its text if the artist reopens it. */
  | "not_sent";

/** Null for the drafts that saving the shared message rewrites. */
export function keptReason(state: MessageState, hasOwnText: boolean): KeptReason | null {
  switch (state) {
    case "draft":
      return hasOwnText ? "personal" : null;
    case "approved":
    case "queued":
    case "sending":
    case "awaiting_manual":
      return "approved";
    case "sent":
      return "sent";
    case "failed":
    case "cancelled":
      return "not_sent";
  }
}
