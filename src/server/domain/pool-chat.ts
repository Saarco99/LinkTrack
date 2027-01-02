/*
 * The rules of a chat between one listener and one artist in the pool
 * (ADR-0008 section 4). Free of imports: the page uses them too.
 */

export type Side = "artist" | "listener";

export const MESSAGE_MAX = 500;
/** Messages one side may write without an answer. */
export const IN_A_ROW = 3;
/** Chats one listener may start in a day. */
export const CHATS_A_DAY = 20;
/** What a report keeps of the talk before the message it is about. */
export const KEPT_BEFORE_REPORT = 5;
/** A chat goes this long after its last message. */
export const CHAT_MONTHS = 12;

/** Why somebody cannot write in a chat now. */
export type WriteProblem =
  /** The pool is not there for them. */
  | "closed"
  /** An admin blocked their account. */
  | "shut_out"
  | "you_blocked"
  /** The other side blocked them, or cannot use the pool any more. It does not say which. */
  | "over"
  /** They wrote IN_A_ROW messages, and wait for an answer. */
  | "wait";

export interface WriteFacts {
  side: Side;
  poolOpen: boolean;
  shutOut: boolean;
  otherShutOut: boolean;
  blockedBy: Record<Side, boolean>;
  /** Who wrote the last messages, the newest first. */
  newest: readonly Side[];
}

export const otherSide = (side: Side): Side => (side === "artist" ? "listener" : "artist");

export function whyNotWrite(facts: WriteFacts): WriteProblem | null {
  const { side, blockedBy, newest } = facts;
  if (facts.shutOut) return "shut_out";
  if (!facts.poolOpen) return "closed";
  if (blockedBy[side]) return "you_blocked";
  if (blockedBy[otherSide(side)] || facts.otherShutOut) return "over";
  const last = newest.slice(0, IN_A_ROW);
  return last.length === IN_A_ROW && last.every((from) => from === side) ? "wait" : null;
}

const plain = (name: string | null): string =>
  (name ?? "").normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
/** What stands between two artists of one track. "X" alone counts only between two names. */
const BESIDE =
  /\s*[,;/&+|×()[\]]\s*(?:(?:and|with|vs|feat|ft|featuring)\.?\s)?|\s(?:and|with|x|vs|b2b|feat|ft|featuring)\.?\s/;

/**
 * Whether a track may lead to a chat, which shows the name of the artist's
 * profile. From a track under another name it would connect the two, and an
 * artist may have a name that nobody should connect with them. With a second
 * artist beside it, the profile's name is still on the track; as a part of a
 * longer name it is another one.
 */
export function namesTheProfile(onTrack: string | null, profile: string | null): boolean {
  const track = plain(onTrack);
  // The track has no name of its own, and shows the profile's.
  if (track === "") return true;
  const name = plain(profile);
  return name !== "" && (track === name || track.split(BESIDE).includes(name));
}

/** Why a listener cannot start a chat from a track they can hear now. */
export type StartProblem = "messages_off" | "too_many_chats";

export function whyNotStart(facts: {
  takesMessages: boolean;
  startedToday: number;
}): StartProblem | null {
  if (!facts.takesMessages) return "messages_off";
  return facts.startedToday >= CHATS_A_DAY ? "too_many_chats" : null;
}

/** Whether a message is new for one side: it counts at the inbox and in the daily email. */
export function isUnread(
  message: { from: Side; at: Date; removed: boolean },
  reader: { side: Side; readAt: Date | null; blocked: boolean },
): boolean {
  if (reader.blocked || message.removed || message.from === reader.side) return false;
  return reader.readAt === null || message.at > reader.readAt;
}

export interface TextPart {
  text: string;
  /** Only for an address of this site. */
  href?: string;
}

/** The address as a link, or null when it leads anywhere but to `origin`. */
function ownLink(address: string, origin: string): string | null {
  try {
    const url = new URL(address);
    return url.origin === origin && url.username === "" && url.password === "" ? url.href : null;
  } catch {
    return null;
  }
}

/** Splits a message into words and links. Only addresses of `origin` become links. */
export function linkParts(text: string, origin: string): TextPart[] {
  const parts: TextPart[] = [];
  let end = 0;
  for (const match of text.matchAll(/(^|[\s(<"'])(https?:\/\/[^\s<>"]+)/g)) {
    const [, before = "", found = ""] = match;
    // What ends a sentence is not part of the address.
    const address = found.replace(/[.,;:!?)\]'’]+$/, "");
    const href = ownLink(address, origin);
    if (href === null) continue;
    const start = match.index + before.length;
    if (start > end) parts.push({ text: text.slice(end, start) });
    parts.push({ text: address, href });
    end = start + address.length;
  }
  if (end < text.length) parts.push({ text: text.slice(end) });
  return parts;
}

/** Part of a chat: its messages, the oldest first, and whether there are any before them. */
interface Stretch<Message> {
  messages: readonly Message[];
  hasOlder: boolean;
}

/**
 * What the page shows once the server sent the newest messages. After a long
 * time away they may not reach back to the ones on the page: then the page
 * starts over from them, because a gap in the middle would not show.
 */
export function withNewest<Message extends { id: string; at: string }>(
  known: Stretch<Message> | null,
  newest: Stretch<Message>,
): { messages: Message[]; hasOlder: boolean } {
  const ids = new Set(known?.messages.map(({ id }) => id));
  const joins = !newest.hasOlder || newest.messages.some(({ id }) => ids.has(id));
  if (known === null || !joins) return { ...newest, messages: [...newest.messages] };
  return {
    messages: mergeMessages(known.messages, newest.messages),
    hasOlder: known.hasOlder,
  };
}

/** The messages on the page with those that came in: each once, the oldest first. */
export function mergeMessages<Message extends { id: string; at: string }>(
  known: readonly Message[],
  incoming: readonly Message[],
): Message[] {
  const byId = new Map([...known, ...incoming].map((message) => [message.id, message]));
  return [...byId.values()].sort((one, other) => Date.parse(one.at) - Date.parse(other.at));
}
