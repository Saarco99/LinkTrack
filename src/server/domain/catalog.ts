import { z } from "zod";
import { contactLimits } from "./contacts/contact-input";

/*
 * The artist's catalog (Pro and Max): one set of tracks for everyone, and one
 * lasting private page per contact. These rules decide who gets the page,
 * when it is open, and when a track's download works. Pure: the services
 * load the facts and ask.
 */

export const CATALOG_DOWNLOADS = ["off", "on", "after_answer"] as const;
export type CatalogDownload = (typeof CATALOG_DOWNLOADS)[number];

export const CATALOG_AUDIENCES = ["everyone", "chosen"] as const;
export type CatalogAudience = (typeof CATALOG_AUDIENCES)[number];

export const CONTACT_TIERS = ["A", "B", "C"] as const;
export type ContactTier = (typeof CONTACT_TIERS)[number];

/** Enough for a real catalog, and a page a phone still scrolls through. */
export const MAX_CATALOG_TRACKS = 50;

/** The catalog's own words: the page heading, the track list heading and the email line. */
export const CATALOG_WORD_KEYS = ["heading", "section", "emailLine"] as const;
export type CatalogWordKey = (typeof CATALOG_WORD_KEYS)[number];
export type CatalogWords = Partial<Record<CatalogWordKey, string>>;

export const catalogWordLimits: Record<CatalogWordKey, number> = {
  heading: 80,
  section: 40,
  emailLine: 80,
};

// Plain words on one line, like the listening page's words (page-words.ts).
const PLAIN = /^[^<>{}\p{Cc}]*$/u;

const wordSchema = (max: number) =>
  z
    .string()
    .trim()
    .max(max, { message: "tooLong" })
    .regex(PLAIN, { message: "invalidCharacters" })
    .optional();

/** Empty words are dropped, so the page's own text shows for them. */
export const catalogWordsSchema = z
  .strictObject({
    heading: wordSchema(catalogWordLimits.heading),
    section: wordSchema(catalogWordLimits.section),
    emailLine: wordSchema(catalogWordLimits.emailLine),
  })
  .transform(
    (words): CatalogWords =>
      Object.fromEntries(
        Object.entries(words).filter(([, text]) => text !== undefined && text !== ""),
      ),
  );

export const catalogTrackSchema = z.strictObject({
  trackId: z.uuid(),
  download: z.enum(CATALOG_DOWNLOADS),
});

export const catalogSettingsSchema = z.strictObject({
  inEmails: z.boolean(),
  audience: z.enum(CATALOG_AUDIENCES),
  lists: z
    .array(z.string().trim().min(1).max(contactLimits.tags.maxLength))
    .max(contactLimits.tags.maxItems),
  tiers: z.array(z.enum(CONTACT_TIERS)).max(CONTACT_TIERS.length),
  words: catalogWordsSchema,
  tracks: z
    .array(catalogTrackSchema)
    .max(MAX_CATALOG_TRACKS)
    .refine((tracks) => new Set(tracks.map((track) => track.trackId)).size === tracks.length, {
      message: "duplicateTrack",
    }),
});
export type CatalogSettingsInput = z.infer<typeof catalogSettingsSchema>;

/** The editor sends everything as one JSON field. */
export const catalogSettingsInputSchema = z
  .string()
  .transform((text, ctx): unknown => {
    try {
      return JSON.parse(text);
    } catch {
      ctx.addIssue({ code: "custom", message: "invalid", input: text });
      return z.NEVER;
    }
  })
  .pipe(catalogSettingsSchema);

export interface AudienceChoice {
  audience: CatalogAudience;
  lists: readonly string[];
  tiers: readonly ContactTier[];
}

/** Whether a contact is among the people whose emails carry the catalog link. */
export function inCatalogAudience(
  person: { tags: readonly string[]; tier: ContactTier | null },
  choice: AudienceChoice,
): boolean {
  if (choice.audience === "everyone") return true;
  return (
    person.tags.some((tag) => choice.lists.includes(tag)) ||
    (person.tier !== null && choice.tiers.includes(person.tier))
  );
}

export type CatalogClosedReason = "no_plan" | "not_contactable" | "turned_off" | "ended" | "empty";

export interface CatalogPageFacts {
  /** The workspace's plan includes the catalog now. */
  planIncludes: boolean;
  /** Not opted out, not do-not-contact, not archived, not sample data. */
  contactable: boolean;
  turnedOff: boolean;
  endsAt: Date | null;
  trackCount: number;
  now: Date;
}

/**
 * Whether a person's catalog page opens. Every closed reason looks the same to
 * the visitor (CLAUDE.md §10); the reason is for the artist's screens only.
 */
export function catalogPageOpen(
  facts: CatalogPageFacts,
): { open: true } | { open: false; reason: CatalogClosedReason } {
  if (!facts.planIncludes) return { open: false, reason: "no_plan" };
  if (!facts.contactable) return { open: false, reason: "not_contactable" };
  if (facts.turnedOff) return { open: false, reason: "turned_off" };
  if (facts.endsAt !== null && facts.endsAt.getTime() <= facts.now.getTime()) {
    return { open: false, reason: "ended" };
  }
  if (facts.trackCount === 0) return { open: false, reason: "empty" };
  return { open: true };
}

/** Whether a message to this person gets the catalog link. */
export function catalogGoesInEmails(
  facts: CatalogPageFacts & { inEmails: boolean; inAudience: boolean },
): boolean {
  return facts.inEmails && facts.inAudience && catalogPageOpen(facts).open;
}

export type CatalogDownloadState = "off" | "needs_answer" | "ready";

/** "After an answer": any of the three answers unlocks the download. */
export function catalogDownloadState(
  mode: CatalogDownload,
  input: { hasFile: boolean; answered: boolean },
): CatalogDownloadState {
  if (mode === "off" || !input.hasFile) return "off";
  if (mode === "after_answer" && !input.answered) return "needs_answer";
  return "ready";
}

/** Tracks added since the person's last visit. A first visit has none. */
export function newTrackIds(
  tracks: readonly { trackId: string; addedAt: Date }[],
  lastVisitAt: Date | null,
): Set<string> {
  if (lastVisitAt === null) return new Set();
  return new Set(
    tracks
      .filter((track) => track.addedAt.getTime() > lastVisitAt.getTime())
      .map((track) => track.trackId),
  );
}
