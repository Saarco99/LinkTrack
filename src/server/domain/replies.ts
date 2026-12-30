/** The longest preview kept of a reply (ADR-0003 §3, `reply.snippet`). */
export const REPLY_SNIPPET_MAX = 280;

/**
 * Replies are looked for this long after a promo goes out. It also bounds
 * the first scan of a mailbox, so a large inbox is never read from the start.
 */
export const REPLY_LOOKBACK_DAYS = 90;

/** At most this many new emails are read per account and run; the next run goes on. */
export const REPLY_BATCH_SIZE = 500;

const MESSAGE_ID = /<[^<>\s]+>/g;

/** The Message-IDs in an `In-Reply-To` or `References` header, in order, without repeats. */
export function messageIdsIn(...headers: (string | null | undefined)[]): string[] {
  const ids = new Set<string>();
  for (const header of headers) {
    for (const match of (header ?? "").matchAll(MESSAGE_ID)) ids.add(match[0]);
  }
  return [...ids];
}

// Older programs use a header of their own, or their own word in `Precedence`.
// Its usual words, "bulk" and "list", say nothing about who wrote the email.
const ANSWERED_BY_MACHINE = ["auto-submitted", "x-autoreply", "x-autorespond"] as const;

/** The headers `isAutomaticAnswer` reads. */
export const AUTOMATIC_ANSWER_HEADERS = [...ANSWERED_BY_MACHINE, "precedence"] as const;

/**
 * Whether a mailbox wrote this email by itself, such as an out-of-office
 * answer. `Auto-Submitted` is the standard (RFC 3834 §5): any value but "no"
 * means that no person wrote it. `fields` has lower-case names.
 */
export function isAutomaticAnswer(fields: ReadonlyMap<string, string>): boolean {
  // The first word: a comment or parameters may follow it.
  const word = (name: string) => /[^\s;()]+/.exec(fields.get(name) ?? "")?.[0].toLowerCase();
  if (word("precedence") === "auto_reply") return true;
  return ANSWERED_BY_MACHINE.some((name) => (word(name) ?? "no") !== "no");
}

// Where the quoted promo or a signature starts. Everything from there on is
// the artist's own text or noise, never the recipient's answer.
const QUOTE_STARTS: readonly RegExp[] = [
  /^>/,
  /wrote:\s*$/i,
  /^-{2,}\s*original message/i,
  /^_{5,}/,
  /^from:\s/i,
  /^-- ?$/,
  /^sent from my /i,
];

/**
 * A short preview of what the recipient wrote: their own lines only, on one
 * line, cut at a word to at most `REPLY_SNIPPET_MAX` characters. Null when
 * nothing of their own is left.
 */
export function replySnippet(text: string): string | null {
  const own: string[] = [];
  for (const line of text.replace(/\r\n?/g, "\n").split("\n")) {
    const trimmed = line.trim();
    if (QUOTE_STARTS.some((pattern) => pattern.test(trimmed))) {
      // A two-line "On <date>, <name>" / "<address> wrote:" attribution
      // leaves its first line behind.
      if (/wrote:\s*$/i.test(trimmed)) {
        while (own.length > 0 && own.at(-1) === "") own.pop();
        if (/^On\s/.test(own.at(-1) ?? "")) own.pop();
      }
      break;
    }
    own.push(trimmed);
  }
  const joined = own.join(" ").replace(/\s+/g, " ").trim();
  if (joined === "") return null;
  if (joined.length <= REPLY_SNIPPET_MAX) return joined;
  const cut = joined.slice(0, REPLY_SNIPPET_MAX - 1);
  const atWord = cut.lastIndexOf(" ");
  return `${(atWord > REPLY_SNIPPET_MAX / 2 ? cut.slice(0, atWord) : cut).trimEnd()}…`;
}

export interface ReplyCursor {
  /** The mailbox's UIDVALIDITY when it was last read; null before the first read. */
  uidValidity: number | null;
  /** The highest UID already read. */
  lastUid: number | null;
}

export type SyncPlan =
  /** Read emails with a UID above this one. */
  | { kind: "after"; uid: number }
  /** Search by date: the first read, or the server renumbered its emails. */
  | { kind: "since"; since: Date };

/**
 * Where to start reading. UIDs only stay meaningful while UIDVALIDITY is
 * unchanged (RFC 9051 §2.3.1.1); otherwise the read starts again from the
 * oldest promo that can still get a reply.
 */
export function planReplySync(input: {
  cursor: ReplyCursor;
  uidValidity: number;
  oldestSentAt: Date | null;
  now: Date;
}): SyncPlan {
  const { cursor } = input;
  if (cursor.uidValidity === input.uidValidity && cursor.lastUid !== null) {
    return { kind: "after", uid: cursor.lastUid };
  }
  const lookback = new Date(input.now.getTime() - REPLY_LOOKBACK_DAYS * 24 * 60 * 60 * 1000);
  const since = input.oldestSentAt && input.oldestSentAt > lookback ? input.oldestSentAt : lookback;
  return { kind: "since", since };
}
