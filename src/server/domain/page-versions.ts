import { z } from "zod";
import type { ContactRole } from "./contacts/contact-options";
import { plainWord, pageWordLimits, type PageWordError, type PageWords } from "./page-words";

/**
 * Page versions (Pro and Max, issue #169): the listening page of a track with
 * other words for DJs, labels, producers or press. The role on a contact picks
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

/** Only what the artist wrote; anything missing is as on the normal page. */
export type VersionWords = Partial<Record<VersionWordKey, string>>;

export const versionWordLimits: Record<VersionWordKey, number> = {
  /** A line under the greeting, which only versions have. */
  opening: 160,
  preferredVersion: pageWordLimits.preferredVersion,
  /** Longer than on the normal page: this is where a label is asked what it thinks. */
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
});
export type PageVersionInput = z.output<typeof pageVersionInputSchema>;

/** Whether two versions say the same to the same people. */
export const samePageVersion = (one: PageVersionInput, other: PageVersionInput): boolean =>
  one.name === other.name &&
  PAGE_VERSION_ROLES.every((role) => one.roles.includes(role) === other.roles.includes(role)) &&
  VERSION_WORD_KEYS.every((key) => (one.words[key] ?? "") === (other.words[key] ?? ""));

export interface PageVersion extends PageVersionInput {
  id: string;
}

export type PageVersionField = "name" | VersionWordKey;
export type PageVersionFieldError = PageWordError | "required";

/** The same rules the server uses, as field → error, for the editor. */
export function versionErrorsOf({
  name,
  words,
}: {
  name: string;
  words: VersionWords;
}): Partial<Record<PageVersionField, PageVersionFieldError>> {
  const parsed = pageVersionInputSchema.safeParse({ name, words, roles: [] });
  if (parsed.success) return {};
  const errors: Partial<Record<PageVersionField, PageVersionFieldError>> = {};
  for (const { path, message } of parsed.error.issues) {
    const field = (path[0] === "words" ? path[1] : path[0]) as PageVersionField;
    errors[field] ??=
      message === "tooLong" || message === "required" ? message : "invalidCharacters";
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

/** The ready-made starts; their words are in the messages, and the artist can change them all. */
export const VERSION_STARTS = [
  { id: "djs", role: "dj" },
  { id: "labels", role: "label" },
  { id: "producers", role: "producer" },
] as const satisfies readonly { id: string; role: PageVersionRole }[];
export type VersionStartId = (typeof VERSION_STARTS)[number]["id"];
