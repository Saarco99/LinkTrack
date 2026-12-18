import { parseTemplate, type MergeField } from "./merge-fields";

export interface MessageValues {
  subject: string;
  body: string;
}

/** Saved texts hold CRLF, because forms submit it; the editor works with LF only. */
export function normalizeLineBreaks(text: string): string {
  return text.replace(/\r\n?/g, "\n");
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

/** Whether replacing the message would lose words the artist wrote. */
export function hasArtistText(text: MessageValues, starts: StartTexts): boolean {
  const empty = text.subject.trim() === "" && text.body.trim() === "";
  return !empty && chosenStart(text, starts) === null;
}
