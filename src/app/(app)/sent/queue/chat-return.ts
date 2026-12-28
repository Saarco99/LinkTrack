/*
 * Coming back from a chat that was opened on a phone. The page may have waited
 * behind the app, been put back by the browser, or been loaded again, so the
 * open question is kept in this tab: only the message id, never a name, a
 * number or a private link (CLAUDE.md §2.3).
 */

const KEY = "linktrack:chat-opened";

/**
 * How long a chat counts as opening while nobody was seen leaving. An app may
 * open without the page noticing, or not at all, and nobody should be stuck.
 */
const OPENING_LIMIT_MS = 5000;

/** The chat opened by the page as it stands; null after a load, when only the id is kept. */
let opened: { id: string; left: boolean; back: boolean; waited: boolean } | null = null;
const listeners = new Set<() => void>();

function changed(): void {
  for (const onChange of listeners) onChange();
}

function keep(id: string | null): void {
  try {
    if (id === null) window.sessionStorage.removeItem(KEY);
    else window.sessionStorage.setItem(KEY, id);
  } catch {
    // Private windows may refuse: the question then lasts as long as the page.
  }
}

function kept(): string | null {
  try {
    return window.sessionStorage.getItem(KEY);
  } catch {
    return null;
  }
}

/** Call before leaving for the chat: the page may be gone right after. */
export function chatOpened(messageId: string): void {
  const chat = { id: messageId, left: false, back: false, waited: false };
  opened = chat;
  setTimeout(() => {
    chat.waited = true;
    if (opened === chat) changed();
  }, OPENING_LIMIT_MS);
  keep(messageId);
  changed();
}

/** The artist said what happened to this message, here or with another button. */
export function chatAnswered(messageId: string): void {
  if ((opened?.id ?? kept()) !== messageId) return;
  opened = null;
  keep(null);
  changed();
}

/** The message to ask about now: its chat was opened, and the artist is back. */
export function askAbout(): string | null {
  if (opened === null) return kept();
  return opened.back ? opened.id : null;
}

/**
 * The chat was opened and the artist is still here: its website may take
 * seconds to answer, and nobody can have sent anything yet.
 */
export function isOpening(): boolean {
  return opened !== null && !opened.left && !opened.waited;
}

function leave(): void {
  if (!opened || opened.left) return;
  opened.left = true;
  changed();
}

function comeBack(): void {
  if (!opened?.left || opened.back || document.visibilityState === "hidden") return;
  opened.back = true;
  changed();
}

function onVisibility(): void {
  if (document.visibilityState === "hidden") leave();
  else comeBack();
}

/** Calls back when `askAbout` or `isOpening` may answer differently. */
export function watchReturn(onChange: () => void): () => void {
  if (listeners.size === 0) listen();
  listeners.add(onChange);
  return () => {
    listeners.delete(onChange);
    if (listeners.size === 0) stopListening();
  };
}

function listen(): void {
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("pagehide", leave);
  window.addEventListener("pageshow", comeBack);
  // On a tablet the app can open beside the browser, which then stays visible.
  window.addEventListener("blur", leave);
  window.addEventListener("focus", comeBack);
}

function stopListening(): void {
  document.removeEventListener("visibilitychange", onVisibility);
  window.removeEventListener("pagehide", leave);
  window.removeEventListener("pageshow", comeBack);
  window.removeEventListener("blur", leave);
  window.removeEventListener("focus", comeBack);
}
