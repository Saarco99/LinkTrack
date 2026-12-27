import { z } from "zod";
import type { MessageValues } from "@/server/domain/message-compose";

/*
 * What a page of this tab holds that is not saved yet. A link, closing the tab
 * and signing out ask first; the browser's Back button cannot be asked to
 * wait, so a typed message is also kept in this tab and put back later.
 */

export interface UnsavedWork {
  /** True while leaving would lose something. */
  unsaved: boolean;
  /** Runs when a question about leaving opens: nothing opens by itself behind it. */
  onAsk?: () => void;
  /** Runs when the artist chose to leave without saving. */
  discard?: () => void;
}

let page: UnsavedWork | null = null;

/** Says what the page on screen holds, until the returned function is called. */
export function holdUnsavedWork(next: UnsavedWork): () => void {
  page = next;
  return () => {
    if (page === next) page = null;
  };
}

export function hasUnsavedWork(): boolean {
  return page?.unsaved ?? false;
}

/** Says that a question about leaving opens. */
export function askAboutUnsavedWork(): void {
  page?.onAsk?.();
}

/** The artist chose to leave: drops the work, and nothing asks again. */
export function discardUnsavedWork(): void {
  const left = page;
  page = null;
  left?.discard?.();
}

const PREFIX = "linktrack:message:";
/** Whose text this tab keeps. */
const OWNER = "linktrack:typed-by";
const messageText = z.object({ subject: z.string(), body: z.string() });
const typedMessage = z.object({
  text: messageText,
  base: messageText.nullable(),
  sent: messageText.nullable(),
});

/** Text typed on the message step, kept until the server is known to have it. */
export interface TypedMessage {
  text: MessageValues;
  /** The saved message this text was typed over; null when there was none. */
  base: MessageValues | null;
  /**
   * What was last sent to be saved. The answer may never come (offline, signed
   * out) or reach another page, so sending alone does not drop the text.
   */
  sent: MessageValues | null;
}

export function sameText(a: MessageValues | null, b: MessageValues | null): boolean {
  if (a === null || b === null) return a === b;
  return a.subject === b.subject && a.body === b.body;
}

/**
 * How typed text stands to the saved message of now: it is that message, it is
 * a change to it, or the saved message became another one since.
 */
export function typedStanding(
  typed: TypedMessage,
  saved: MessageValues | null,
): "saved" | "unsaved" | "moved" {
  if (sameText(typed.text, saved)) return "saved";
  const known = sameText(typed.base, saved) || (saved !== null && sameText(typed.sent, saved));
  return known ? "unsaved" : "moved";
}

/** Private windows and full storage may refuse; the text then lasts as long as the page. */
const refused = new Map<string, string>();
const listeners = new Set<() => void>();

function read(key: string): string | null {
  const kept = refused.get(key);
  if (kept !== undefined) return kept;
  try {
    return window.sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function remove(key: string): void {
  refused.delete(key);
  try {
    window.sessionStorage.removeItem(key);
  } catch {
    // Nothing was stored there.
  }
}

/** Calls back when kept text is dropped. Keeping text is the page's own doing. */
export function watchTyped(onDropped: () => void): () => void {
  listeners.add(onDropped);
  return () => listeners.delete(onDropped);
}

export function keepTyped(campaignId: string, typed: TypedMessage): void {
  const key = PREFIX + campaignId;
  const { text, base, sent } = typed;
  const raw = JSON.stringify({ text, base, sent });
  try {
    window.sessionStorage.setItem(key, raw);
    refused.delete(key);
  } catch {
    refused.set(key, raw);
  }
}

export function forgetTyped(campaignId: string): void {
  if (readTyped(campaignId) === null) return;
  remove(PREFIX + campaignId);
  for (const onDropped of listeners) onDropped();
}

/** The server has what was sent: only words typed after that are still unsaved. */
export function confirmSaved(campaignId: string): void {
  const typed = parseTyped(readTyped(campaignId));
  if (typed === null || typed.sent === null) return;
  if (sameText(typed.text, typed.sent)) forgetTyped(campaignId);
  else keepTyped(campaignId, { text: typed.text, base: typed.sent, sent: null });
}

/** True while this tab keeps a typed message, also of a page that is not on screen. */
export function keepsTypedText(): boolean {
  if (refused.size > 0) return true;
  try {
    return Object.keys(window.sessionStorage).some((key) => key.startsWith(PREFIX));
  } catch {
    return false;
  }
}

/** As stored, so React can compare it between renders. */
export function readTyped(campaignId: string): string | null {
  return read(PREFIX + campaignId);
}

export function parseTyped(raw: string | null): TypedMessage | null {
  if (raw === null) return null;
  try {
    return typedMessage.safeParse(JSON.parse(raw)).data ?? null;
  } catch {
    return null;
  }
}

/**
 * Says who uses this tab now. Text of someone else goes: after a session that
 * ended by itself, nobody pressed Sign out to remove it.
 */
export function claimTyped(userId: string): void {
  try {
    const owner = window.sessionStorage.getItem(OWNER);
    if (owner === userId) return;
    if (owner !== null) forgetEverythingUnsaved();
    window.sessionStorage.setItem(OWNER, userId);
  } catch {
    // Nothing is stored in this tab, so nothing outlives the page either.
  }
}

/** For signing out: the next account in this tab finds nothing of this one. */
export function forgetEverythingUnsaved(): void {
  discardUnsavedWork();
  refused.clear();
  try {
    for (const key of Object.keys(window.sessionStorage)) if (key.startsWith(PREFIX)) remove(key);
  } catch {
    // Nothing was stored there.
  }
  for (const onDropped of listeners) onDropped();
}
