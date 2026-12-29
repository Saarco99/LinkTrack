import { z } from "zod";
import type { ContactRole } from "./contacts/contact-options";
import {
  pageQuestionsSchema,
  sameQuestions,
  type PageQuestion,
  type QuestionKind,
} from "./page-questions";
import { plainWord, pageWordLimits, type PageWordError, type PageWords } from "./page-words";

/**
 * Page versions (Pro and Max, issue #169): the listening page of a track with
 * other words and questions for DJs, labels, producers or press. The role on a contact picks
 * the version. Everyone else gets the normal page (domain/page-words.ts).
 */

/**
 * The same on Pro and Max (maintainer decision). There are four roles to pick
 * from and a role belongs to one version, so four versions can be seen by
 * somebody. The fifth is room to write the next one before giving it a role.
 */
export const MAX_PAGE_VERSIONS = 5;

export const PAGE_VERSION_NAME_MAX = 40;

/** "Other" means that nothing is known about someone, so it always gets the normal page. */
export const PAGE_VERSION_ROLES = [
  "dj",
  "label",
  "producer",
  "press",
] as const satisfies readonly ContactRole[];
export type PageVersionRole = (typeof PAGE_VERSION_ROLES)[number];

/**
 * The words a version may change. Left out on purpose, so the numbers stay
 * honest: the "Will you play it?" question and its buttons, because only that
 * question may count as "will play", and the rating label, because an average
 * must not mix two questions. The heading above the stars belongs to that
 * question: under "Does it fit your label?" the same stars mean another thing.
 */
export const VERSION_WORD_KEYS = ["opening", "preferredVersion", "comment"] as const;
export type VersionWordKey = (typeof VERSION_WORD_KEYS)[number];

/** Parts of the page a version can leave out. The notice and the opt-out always stay. */
export const PAGE_PARTS = ["highlight", "about", "links"] as const;
export type PagePart = (typeof PAGE_PARTS)[number];

/** Only what the artist wrote; anything missing is as on the normal page. */
export type VersionWords = Partial<Record<VersionWordKey, string>>;

export const versionWordLimits: Record<VersionWordKey, number> = {
  /** A line under the greeting, which only versions have. */
  opening: 160,
  preferredVersion: pageWordLimits.preferredVersion,
  /** Longer than on the normal page, so it can ask something. */
  comment: 80,
};

/** Everything a listening page of a track may show in the artist's words. */
export type ShownPageWords = PageWords & Pick<VersionWords, "opening">;

const wordsShape = Object.fromEntries(
  VERSION_WORD_KEYS.map((key) => [key, plainWord(versionWordLimits[key]).optional()]),
) as Record<VersionWordKey, z.ZodOptional<ReturnType<typeof plainWord>>>;

/** Strict: a word that is not in the list, such as the play question, is refused. */
export const versionWordsSchema = z
  .strictObject(wordsShape)
  .transform((words): VersionWords =>
    Object.fromEntries(
      Object.entries(words).filter(([, text]) => text !== undefined && text !== ""),
    ),
  );

export const pageVersionInputSchema = z.strictObject({
  name: plainWord(PAGE_VERSION_NAME_MAX).min(1, { message: "required" }),
  roles: z
    .array(z.enum(PAGE_VERSION_ROLES))
    .max(PAGE_VERSION_ROLES.length)
    // In the list's own order, each once.
    .transform((roles) => PAGE_VERSION_ROLES.filter((role) => roles.includes(role))),
  words: versionWordsSchema,
  /** Whether the page asks "Will you play it?", in LinkTrack's own words. */
  asksWillPlay: z.boolean().default(true),
  questions: pageQuestionsSchema.default([]),
  /** What this page does not show. */
  hides: z
    .array(z.enum(PAGE_PARTS))
    .max(PAGE_PARTS.length)
    .transform((parts) => PAGE_PARTS.filter((part) => parts.includes(part)))
    .default([]),
});
export type PageVersionInput = z.output<typeof pageVersionInputSchema>;

/** Whether two versions say the same to the same people. */
export const samePageVersion = (one: PageVersionInput, other: PageVersionInput): boolean =>
  one.name === other.name &&
  PAGE_VERSION_ROLES.every((role) => one.roles.includes(role) === other.roles.includes(role)) &&
  VERSION_WORD_KEYS.every((key) => (one.words[key] ?? "") === (other.words[key] ?? "")) &&
  one.asksWillPlay === other.asksWillPlay &&
  PAGE_PARTS.every((part) => one.hides.includes(part) === other.hides.includes(part)) &&
  sameQuestions(one.questions, other.questions);

export interface PageVersion extends PageVersionInput {
  id: string;
}

/**
 * A box of the editor: `name`, a word, or a part of a question by its place,
 * such as `questions.0.text` or `questions.1.choices.2`.
 */
export type PageVersionErrors = Partial<Record<string, PageVersionFieldError>>;
export type PageVersionFieldError = PageWordError | "required" | "repeated";
const FIELD_ERRORS: readonly string[] = [
  "tooLong",
  "required",
  "repeated",
] satisfies PageVersionFieldError[];

/** The same rules the server uses, as field → error, for the editor. */
export function versionErrorsOf({
  name,
  words,
  questions,
}: {
  name: string;
  words: VersionWords;
  questions: readonly unknown[];
}): PageVersionErrors {
  const parsed = pageVersionInputSchema.safeParse({ name, words, questions, roles: [] });
  if (parsed.success) return {};
  const errors: PageVersionErrors = {};
  for (const { path, message } of parsed.error.issues) {
    errors[(path[0] === "words" ? path.slice(1) : path).join(".")] ??= FIELD_ERRORS.includes(
      message,
    )
      ? (message as PageVersionFieldError)
      : "invalidCharacters";
  }
  return errors;
}

/** The version for someone with this role; null: the normal page. */
export function versionForRole<Version extends Pick<PageVersion, "roles">>(
  versions: readonly Version[],
  role: ContactRole | null,
): Version | null {
  return versions.find(({ roles }) => roles.some((own) => own === role)) ?? null;
}

/** The page picked for one person in one campaign; "role" follows their role, as for everybody. */
export type PageChoice = { kind: "role" } | { kind: "normal" } | { kind: "version"; id: string };

export const pageChoiceSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("role") }),
  z.strictObject({ kind: z.literal("normal") }),
  z.strictObject({ kind: z.literal("version"), id: z.uuid() }),
]);

/** The version for one person; null: the normal page. What was picked for them wins. */
export function versionForPerson<Version extends Pick<PageVersion, "id" | "roles">>(
  versions: readonly Version[],
  person: { role: ContactRole | null; choice: PageChoice },
): Version | null {
  const { choice, role } = person;
  if (choice.kind === "normal") return null;
  if (choice.kind === "version") return versions.find(({ id }) => id === choice.id) ?? null;
  return versionForRole(versions, role);
}

export type PageVersionProblem = "too_many" | "role_taken";

/** Why this version cannot be saved next to the others, or null. `id` is null for a new one. */
export function versionProblem(
  versions: readonly Pick<PageVersion, "id" | "roles">[],
  id: string | null,
  roles: readonly PageVersionRole[],
): PageVersionProblem | null {
  if (id === null && versions.length >= MAX_PAGE_VERSIONS) return "too_many";
  const others = versions.filter((version) => version.id !== id);
  return roles.some((role) => versionForRole(others, role) !== null) ? "role_taken" : null;
}

/**
 * The words on a version's page. What the artist left empty is as on their
 * normal page, and so is everything about the stars. The play question and its
 * buttons are always LinkTrack's own, also when they are renamed on the normal
 * page: on a version, every answer that counts as "will play" was given to
 * "Will you play it?".
 */
export function wordsOfVersion(normal: PageWords, version: VersionWords): ShownPageWords {
  const { feedbackHeading, rating, preferredVersion, comment } = normal;
  return Object.fromEntries(
    Object.entries({ feedbackHeading, rating, preferredVersion, comment, ...version }).filter(
      ([, text]) => text !== undefined,
    ),
  );
}

/** What one listening page shows and asks. It holds no role and no version's name. */
export interface ShownPage {
  words: ShownPageWords;
  asksWillPlay: boolean;
  questions: readonly PageQuestion[];
  hides: readonly PagePart[];
}

/** The page without a version: it always asks "Will you play it?", and nothing of the artist's own. */
export const normalPage = (words: PageWords): ShownPage => ({
  words,
  asksWillPlay: true,
  questions: [],
  hides: [],
});

/** The page somebody with this version gets; null: the normal page. */
export function shownPageOf(
  normal: PageWords,
  version: Pick<PageVersion, "words" | "asksWillPlay" | "questions" | "hides"> | null,
): ShownPage {
  if (version === null) return normalPage(normal);
  const { words, asksWillPlay, questions, hides } = version;
  return { words: wordsOfVersion(normal, words), asksWillPlay, questions, hides };
}

/**
 * The ready-made starts. Their words and questions are in the messages, by
 * these names, and the artist can change them all. Only a DJ is asked "Will
 * you play it?"; the others begin with a main question of their own.
 */
export const VERSION_STARTS = [
  {
    id: "djs",
    role: "dj",
    asksWillPlay: true,
    questions: [{ text: "djs.questions.where", kind: "short_text" }],
  },
  {
    id: "labels",
    role: "label",
    asksWillPlay: false,
    questions: [
      { text: "labels.questions.sign", kind: "yes_maybe_no" },
      { text: "labels.questions.change", kind: "short_text" },
      { text: "labels.questions.when", kind: "short_text" },
    ],
  },
  {
    id: "producers",
    role: "producer",
    asksWillPlay: false,
    questions: [
      { text: "producers.questions.remix", kind: "yes_maybe_no" },
      { text: "producers.questions.mix", kind: "short_text" },
    ],
  },
] as const satisfies readonly {
  id: string;
  role: PageVersionRole;
  asksWillPlay: boolean;
  /** Each with the key of its text in the messages. */
  questions: readonly { text: string; kind: QuestionKind }[];
}[];
export type VersionStartId = (typeof VERSION_STARTS)[number]["id"];
