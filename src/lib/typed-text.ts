/*
 * Whether somebody is writing something on the page of this tab. Only a page
 * that opens by itself has to ask: a link that they press themselves takes a
 * half-written text away, as everywhere on the web. What the message step holds
 * is in unsaved-work.ts.
 */

type Field = HTMLInputElement | HTMLTextAreaElement;
const TEXTS = new Set(["text", "email", "url", "tel", "number"]);
const typed = new Set<Field>();

const isField = (target: unknown): target is Field =>
  target instanceof HTMLTextAreaElement ||
  // A search is quickly typed again.
  (target instanceof HTMLInputElement && TEXTS.has(target.type));

function onInput({ target }: Event): void {
  if (isField(target)) typed.add(target);
}

/** Notices what is typed, until the returned function is called. */
export function watchTypedText(): () => void {
  document.addEventListener("input", onInput, { capture: true });
  return () => document.removeEventListener("input", onInput, { capture: true });
}

/**
 * A field may have been saved since, which nothing here can know, so it is a
 * reason to ask and no more. Next.js keeps the last pages, hidden, with what
 * was typed in them: those lose nothing.
 */
export function hasTypedText(): boolean {
  for (const field of typed) if (!field.isConnected) typed.delete(field);
  return [...typed].some((field) => field.value.trim() !== "" && field.getClientRects().length > 0);
}
