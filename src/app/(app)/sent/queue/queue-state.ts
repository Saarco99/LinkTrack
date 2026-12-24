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
  | "invalid_message"
  | "unexpected";

export interface QueueItemStatus {
  busy: "copy" | "send" | "remove" | null;
  /** The text with the private link, once copied; shown so it can be copied by hand too. */
  copiedText: string | null;
  /** False when the clipboard refused and the artist has to copy the text themselves. */
  clipboardWorked: boolean;
  /** Their profile or inbox was opened in a new tab right after the copy. */
  opened: boolean;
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
  | { type: "copied"; id: string; text: string; clipboardWorked: boolean; opened?: boolean }
  | { type: "failed"; id: string; error: QueueItemError }
  /** Sent or removed: it leaves the list and the next message gets focus. */
  | { type: "done"; id: string };

const IDLE: QueueItemStatus = {
  busy: null,
  copiedText: null,
  clipboardWorked: true,
  opened: false,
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
]);

export function isGone(status: QueueItemStatus): boolean {
  return status.error !== null && GONE.has(status.error);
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
    case "copied":
      return update(state, action.id, {
        busy: null,
        copiedText: action.text,
        clipboardWorked: action.clipboardWorked,
        opened: action.opened ?? false,
        error: null,
      });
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
  }
}

export type QueueShortcut = "copy" | "open" | "sent" | "next" | "previous";

const SHORTCUTS: Record<string, QueueShortcut> = {
  c: "copy",
  o: "open",
  s: "sent",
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
}): QueueShortcut | null {
  if (event.altKey || event.ctrlKey || event.metaKey || event.repeat || event.inField) {
    return null;
  }
  return SHORTCUTS[event.key.toLowerCase()] ?? null;
}
