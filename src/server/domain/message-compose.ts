import { z } from "zod";
import { parseTemplate, type MergeField } from "./merge-fields";

export interface MessageValues {
  subject: string;
  body: string;
}

/** Saved texts hold CRLF, because forms submit it; the editor works with LF only. */
export function normalizeLineBreaks(text: string): string {
  return text.replace(/\r\n?/g, "\n");
}

const knownMessages = z
  .array(z.object({ subject: z.string(), body: z.string() }).nullable())
  .min(1)
  .max(3);

/**
 * What a save says it may replace, as the form sends it: the saved message the
 * page shows (null for none), and one it sent earlier without hearing back.
 * Null when it cannot be read, so a save never passes without saying it.
 */
export function parseKnownMessages(raw: unknown): (MessageValues | null)[] | null {
  if (typeof raw !== "string") return null;
  try {
    return knownMessages.safeParse(JSON.parse(raw)).data ?? null;
  } catch {
    return null;
  }
}

/** Whether the saved message is one of these, however their line breaks are written. */
export function isOneOf(
  saved: MessageValues | null,
  known: readonly (MessageValues | null)[],
): boolean {
  return known.some((text) => {
    if (text === null || saved === null) return text === saved;
    return (
      normalizeLineBreaks(text.subject) === normalizeLineBreaks(saved.subject) &&
      normalizeLineBreaks(text.body) === normalizeLineBreaks(saved.body)
    );
  });
}

/**
 * How many characters the text is past a limit. It counts what the server
 * will count: without the spaces around the text, and with each line break as
 * the two characters (CRLF) a submitted form turns it into.
 */
export function textOverLimit(text: string, limit: number): number {
  const submitted = normalizeLineBreaks(text).trim().replaceAll("\n", "\r\n");
  return Math.max(0, submitted.length - limit);
}

const NAME_FIELDS: readonly MergeField[] = ["first_name", "nickname", "name"];
const TRACK_FIELDS: readonly MergeField[] = ["track", "track_title"];

export interface MessageParts {
  name: boolean;
  track: boolean;
  listenLink: boolean;
}

/** The three things a good message has, for the check line under the preview. */
export function messageParts(text: MessageValues, trackTitle: string): MessageParts {
  const body = parseTemplate(text.body, "body").fields;
  const used = [...parseTemplate(text.subject, "subject").fields, ...body];
  const title = trackTitle.trim().toLowerCase();
  const written = `${text.subject}\n${text.body}`.toLowerCase();
  return {
    name: NAME_FIELDS.some((field) => used.includes(field)),
    // Artists also write the title by hand.
    track:
      TRACK_FIELDS.some((field) => used.includes(field)) ||
      (title !== "" && written.includes(title)),
    listenLink: body.includes("listen_link"),
  };
}

/** The texts offered under "Start from". */
export const START_KEYS = ["friend", "dj", "label"] as const;
export type StartKey = (typeof START_KEYS)[number];
export type StartTexts = Record<StartKey, MessageValues>;

/** The starting text the message still is, word for word; null once it is the artist's own. */
export function chosenStart(text: MessageValues, starts: StartTexts): StartKey | null {
  const subject = normalizeLineBreaks(text.subject);
  const body = normalizeLineBreaks(text.body);
  return (
    START_KEYS.find((key) => starts[key].subject === subject && starts[key].body === body) ?? null
  );
}
