import { z } from "zod";
import type { MessageValues } from "@/server/domain/message-compose";

/*
 * What was typed on a campaign's message step and not saved, kept in this tab
 * only. The browser's Back button cannot be asked to wait, so the text is put
 * back when the artist returns. It goes away with the tab.
 */

const keyOf = (campaignId: string) => `linktrack:message:${campaignId}`;
const values = z.object({ subject: z.string(), body: z.string() });
const stored = z.object({ saved: values.nullable(), typed: values });

/** Private windows and full storage may refuse; the text is then only on screen. */
function storage(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

/** `saved` is the message on the server when this was typed. */
export function keepTyped(
  campaignId: string,
  saved: MessageValues | null,
  typed: MessageValues,
): void {
  try {
    storage()?.setItem(keyOf(campaignId), JSON.stringify({ saved, typed }));
  } catch {
    // Nothing to do: leaving still asks first.
  }
}

export function forgetTyped(campaignId: string): void {
  storage()?.removeItem(keyOf(campaignId));
}

/** As stored, so React can compare it between renders. */
export function readTyped(campaignId: string): string | null {
  return storage()?.getItem(keyOf(campaignId)) ?? null;
}

/**
 * The typed text, unless the saved message changed since: then what was typed
 * was saved, or another tab went on from it, and the saved one wins.
 */
export function typedSince(raw: string | null, saved: MessageValues | null): MessageValues | null {
  if (raw === null) return null;
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return null;
  }
  const kept = stored.safeParse(json);
  if (!kept.success) return null;
  const before = kept.data.saved;
  const same =
    before === null || saved === null
      ? before === saved
      : before.subject === saved.subject && before.body === saved.body;
  return same ? kept.data.typed : null;
}
