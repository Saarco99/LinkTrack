import { z } from "zod";
import type { BackdropKind, HeadingFont } from "./listening-style";
import type { PlanBenefit } from "./plans";

/**
 * The words on a listening page the artist may rename (Pro and Max): the
 * "Will you play it?" question, its three buttons, the feedback heading and
 * the labels of the feedback fields. Only what is shown changes: a button
 * keeps its meaning (yes, maybe, no) everywhere else, in results, the CSV,
 * warmth and stats.
 */
export const PAGE_WORD_KEYS = [
  "question",
  "yes",
  "maybe",
  "no",
  "feedbackHeading",
  "rating",
  "preferredVersion",
  "comment",
] as const;
export type PageWordKey = (typeof PAGE_WORD_KEYS)[number];

/** The artist's words, only for what they renamed; anything missing keeps the page's own text. */
export type PageWords = Partial<Record<PageWordKey, string>>;

/** Short enough to fit a phone's button or label. */
export const pageWordLimits: Record<PageWordKey, number> = {
  question: 80,
  yes: 24,
  maybe: 24,
  no: 24,
  feedbackHeading: 40,
  rating: 40,
  preferredVersion: 40,
  comment: 40,
};

// Plain words on one line: no markup, no line breaks, no control characters.
const PLAIN = /^[^<>\p{Cc}]*$/u;

/**
 * Takes out what can come along with pasted text without being seen: marks
 * that turn the direction of the text around them, and line separators. An
 * artist cannot remove what they cannot see, so it is no error. Joiners stay:
 * emoji and several scripts are written with them.
 */
const withoutHidden = (text: string): string =>
  text.replace(/[\u202a-\u202e\u2066-\u2069]/gu, "").replace(/[\u2028\u2029]/gu, " ");

// Text with something to see: an empty-looking button or name helps nobody.
const VISIBLE = /[^\s\p{Default_Ignorable_Code_Point}\p{Cf}\u2800]/u;

/** One text of the artist that is shown on a page of LinkTrack. */
export const plainWord = (max: number) =>
  z
    .string()
    .overwrite(withoutHidden)
    .trim()
    .max(max, { message: "tooLong" })
    .regex(PLAIN, { message: "invalidCharacters" })
    .refine((text) => text === "" || VISIBLE.test(text), { message: "invalidCharacters" });

const wordSchema = (max: number) => plainWord(max).optional();

const shape = Object.fromEntries(
  PAGE_WORD_KEYS.map((key) => [key, wordSchema(pageWordLimits[key])]),
) as Record<PageWordKey, ReturnType<typeof wordSchema>>;

/** The rules on the way in and on the way out; empty words are dropped. */
export const pageWordsSchema = z
  .strictObject(shape)
  .transform((words): PageWords =>
    Object.fromEntries(
      Object.entries(words).filter(([, text]) => text !== undefined && text !== ""),
    ),
  );

/**
 * The words that pass the rules, one by one: for the preview while somebody
 * is typing, and for stored words, where one that no longer passes must not
 * take the others with it.
 */
export function passingWords<Key extends string>(
  schema: z.ZodType<Partial<Record<Key, string>>>,
  keys: readonly Key[],
  raw: unknown,
): Partial<Record<Key, string>> {
  if (typeof raw !== "object" || raw === null) return {};
  const words: Partial<Record<Key, string>> = {};
  for (const key of keys) {
    const parsed = schema.safeParse({ [key]: (raw as Record<string, unknown>)[key] });
    if (parsed.success) Object.assign(words, parsed.data);
  }
  return words;
}

/** The editor sends the words as one JSON field; left out, the saved words stay as they are. */
export const pageWordsInputSchema = z
  .string()
  .optional()
  .transform((text, ctx): unknown => {
    if (text === undefined) return undefined;
    try {
      return JSON.parse(text);
    } catch {
      ctx.addIssue({ code: "custom", message: "invalid", input: text });
      return z.NEVER;
    }
  })
  .pipe(pageWordsSchema.optional());

export type PageWordError = "tooLong" | "invalidCharacters";

/** The same rules the server uses, as field → error, for the editor. */
export function wordErrorsOf(words: PageWords): Partial<Record<PageWordKey, PageWordError>> {
  const parsed = pageWordsSchema.safeParse(words);
  if (parsed.success) return {};
  const errors: Partial<Record<PageWordKey, PageWordError>> = {};
  for (const issue of parsed.error.issues) {
    const key = issue.path[0] as PageWordKey;
    errors[key] ??= issue.message === "tooLong" ? "tooLong" : "invalidCharacters";
  }
  return errors;
}

export const isEmptyPageWords = (words: PageWords): boolean => Object.keys(words).length === 0;

/** The words recipients see: the artist's only while the plan includes them. */
export const shownWordsOf = (saved: PageWords, included: boolean): PageWords =>
  included ? saved : {};

/** The plan benefits one save of the Listening page settings needs. */
export function benefitsUsedBy(
  style: { font: HeadingFont; backdrop: BackdropKind },
  words: PageWords,
): PlanBenefit[] {
  return [
    "ownLook" as const,
    ...(style.font !== "pixel" || style.backdrop !== "plain" ? (["pageStyle"] as const) : []),
    ...(isEmptyPageWords(words) ? [] : (["pageWords"] as const)),
  ];
}
