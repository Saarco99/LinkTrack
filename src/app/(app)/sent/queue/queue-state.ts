/**
 * The send-by-hand list's state in the browser: which message has focus, and
 * what happened to each one. Pure, so the keyboard flow is unit tested.
 */

/** Codes the server returns, plus the browser's own copy failure. */
export type QueueItemError =
  | "not_found"
  | "not_waiting"
  | "opted_out"
  | "do_not_contact"
  | "contact_erased"
  | "contact_merged"
  | "follow_up_not_needed"
  | "link_expired"
  | "link_revoked"
  | "not_copied"
  | "track_not_out"
  | "nothing_to_play"
  | "audio_gone"
  | "invalid_message"
  | "unexpected";

export interface QueueItemStatus {
  busy: "copy" | "send" | "sendAndNext" | "remove" | "edit" | null;
  /** The text with the private link, once copied; shown so it can be copied by hand too. */
  copiedText: string | null;
  /**
   * It was copied, and then another message was: the clipboard holds that
   * one's private link now, so this one has to be copied again.
   */
  replaced: boolean;
  /** False when the clipboard refused and the artist has to copy the text themselves. */
  clipboardWorked: boolean;
  /**
   * Whether their profile, inbox or chat opened after the copy. `blocked`: the
   * browser stopped the tab. `toOpen`: the artist opens it with the link, the
   * only way an iPhone hands it to the app.
   */
  tab: "none" | "opened" | "blocked" | "toOpen";
  error: QueueItemError | null;
}

export interface QueueState {
  /** Messages still on the list, in order. */
  order: string[];
  /** Index into `order` of the message with focus. */
  current: number;
  statuses: Record<string, QueueItemStatus>;
}

export type QueueAction =
  | { type: "next" }
  | { type: "previous" }
  | { type: "focus"; id: string }
  | { type: "started"; id: string; busy: NonNullable<QueueItemStatus["busy"]> }
  | { type: "copied"; id: string; text: string; clipboardWorked: boolean }
  | { type: "tab"; id: string; tab: "opened" | "blocked" | "toOpen" }
  | { type: "failed"; id: string; error: QueueItemError }
  /** Sent, removed or taken back: it leaves the list and the next message gets focus. */
  | { type: "done"; id: string }
  /**
   * The server's list again, for instance when the artist comes back to this
   * page: a message that was edited and approved is on it once more. What the
   * server lists can be tried again, whatever stopped it before.
   */
  | { type: "loaded"; ids: readonly string[] };

const IDLE: QueueItemStatus = {
  busy: null,
  copiedText: null,
  replaced: false,
  clipboardWorked: true,
  tab: "none",
  error: null,
};

/** Errors after which the message is no longer on the server's list. */
const GONE: ReadonlySet<QueueItemError> = new Set([
  "not_found",
  "not_waiting",
  "opted_out",
  "do_not_contact",
  "contact_erased",
  "contact_merged",
  "follow_up_not_needed",
  // A draft again, on the campaign's review step.
  "nothing_to_play",
]);

export function isGone(status: Pick<QueueItemStatus, "error">): boolean {
  return status.error !== null && GONE.has(status.error);
}

/** Another try gives the same answer: only a change to the campaign or the link helps. */
const STUCK: ReadonlySet<QueueItemError> = new Set([
  ...GONE,
  "link_expired",
  "link_revoked",
  "track_not_out",
  "audio_gone",
  "invalid_message",
]);

/** How many people the server looks through for the next one that can get a message. */
export const MAX_NEXT = 20;

/** Messages still to send: without those the server took off its list. */
export function leftToSend(state: QueueState): string[] {
  return state.order.filter((id) => {
    const status = state.statuses[id];
    return status !== undefined && !isGone(status);
  });
}

/**
 * The messages that can go out once `id` is sent, the next one down first and
 * from the top again after the last.
 */
export function sendableAfter(
  state: QueueState,
  id: string,
  canGetIt: (id: string) => boolean,
): string[] {
  const index = state.order.indexOf(id);
  if (index === -1) return [];
  const others = [...state.order.slice(index + 1), ...state.order.slice(0, index)];
  return others.filter((other) => {
    const error = state.statuses[other]?.error ?? null;
    return canGetIt(other) && (error === null || !STUCK.has(error));
  });
}

export function initialQueueState(ids: readonly string[]): QueueState {
  return {
    order: [...ids],
    current: 0,
    statuses: Object.fromEntries(ids.map((id) => [id, IDLE])),
  };
}

function update(state: QueueState, id: string, change: Partial<QueueItemStatus>): QueueState {
  const status = state.statuses[id];
  if (!status) return state;
  return { ...state, statuses: { ...state.statuses, [id]: { ...status, ...change } } };
}

export function queueReducer(state: QueueState, action: QueueAction): QueueState {
  const size = state.order.length;
  switch (action.type) {
    case "next":
      // Wraps, so a skipped message comes round again.
      return size === 0 ? state : { ...state, current: (state.current + 1) % size };
    case "previous":
      return size === 0 ? state : { ...state, current: (state.current - 1 + size) % size };
    case "focus": {
      const index = state.order.indexOf(action.id);
      return index === -1 ? state : { ...state, current: index };
    }
    case "started":
      return update(state, action.id, { busy: action.busy, error: null });
    case "copied": {
      const statuses = Object.fromEntries(
        Object.entries(state.statuses).map(([id, status]) => [
          id,
          // The chat link alone is ready after a return that loaded the page again.
          status.copiedText === null && status.tab === "none"
            ? status
            : { ...status, copiedText: null, replaced: true, tab: "none" as const },
        ]),
      );
      return update({ ...state, statuses }, action.id, {
        busy: null,
        copiedText: action.text,
        replaced: false,
        clipboardWorked: action.clipboardWorked,
        tab: "none",
        error: null,
      });
    }
    case "tab":
      return update(state, action.id, { tab: action.tab });
    case "failed":
      return update(state, action.id, { busy: null, error: action.error });
    case "done": {
      const index = state.order.indexOf(action.id);
      if (index === -1) return state;
      const order = state.order.filter((id) => id !== action.id);
      const statuses = { ...state.statuses };
      delete statuses[action.id];
      // The message after the one that left takes its place.
      const current = order.length === 0 ? 0 : Math.min(state.current, order.length - 1);
      return { order, current, statuses };
    }
    case "loaded": {
      const fresh = initialQueueState(action.ids);
      const statuses = Object.fromEntries(
        fresh.order.map((id) => [id, { ...(state.statuses[id] ?? IDLE), error: null }]),
      );
      const focused = fresh.order.indexOf(state.order[state.current] ?? "");
      return { order: fresh.order, current: Math.max(focused, 0), statuses };
    }
  }
}

/**
 * How long the sent buttons stay quiet once the next person or the question is
 * shown, or the chat was opened: a press that was meant for something else
 * would mark someone who got nothing.
 */
const NEXT_PAUSE_MS = 1000;

export function isTooSoon(now: number, ...shownAt: readonly number[]): boolean {
  return shownAt.some((at) => now - at < NEXT_PAUSE_MS);
}

export type QueueShortcut = "copy" | "open" | "sent" | "sentAndNext" | "next" | "previous";

const SHORTCUTS: Record<string, QueueShortcut> = {
  c: "copy",
  o: "open",
  s: "sent",
  n: "sentAndNext",
  j: "next",
  k: "previous",
};

/**
 * The shortcut a key press means, or null. Typing in a field, holding a
 * modifier (browser and system shortcuts) and auto-repeat never trigger one.
 */
export function shortcutFor(event: {
  key: string;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  repeat: boolean;
  /** The focused element is a text field, a select or editable content. */
  inField: boolean;
  /** A question or notice covers the list. */
  inDialog: boolean;
}): QueueShortcut | null {
  if (event.altKey || event.ctrlKey || event.metaKey || event.repeat) return null;
  if (event.inField || event.inDialog) return null;
  return SHORTCUTS[event.key.toLowerCase()] ?? null;
}
