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

/** The artist chose to leave: drops the work, and nothing asks again. */
export function discardUnsavedWork(): void {
  const left = page;
  page = null;
  left?.discard?.();
}

const PREFIX = "linktrack:message:";
const typedMessage = z.object({ subject: z.string(), body: z.string() });

/** Private windows and full storage may refuse; the text is then only on screen. */
function withStorage<Result>(work: (storage: Storage) => Result): Result | null {
  try {
    return work(window.sessionStorage);
  } catch {
    return null;
  }
}

export function keepTyped(campaignId: string, typed: MessageValues): void {
  withStorage((storage) => storage.setItem(PREFIX + campaignId, JSON.stringify(typed)));
}

export function forgetTyped(campaignId: string): void {
  withStorage((storage) => storage.removeItem(PREFIX + campaignId));
}

/** As stored, so React can compare it between renders. */
export function readTyped(campaignId: string): string | null {
  return withStorage((storage) => storage.getItem(PREFIX + campaignId));
}

export function parseTyped(raw: string | null): MessageValues | null {
  if (raw === null) return null;
  try {
    return typedMessage.safeParse(JSON.parse(raw)).data ?? null;
  } catch {
    return null;
  }
}

/** For signing out: the next account in this tab finds nothing of this one. */
export function forgetEverythingUnsaved(): void {
  discardUnsavedWork();
  withStorage((storage) => {
    for (const key of Object.keys(storage)) if (key.startsWith(PREFIX)) storage.removeItem(key);
  });
}
