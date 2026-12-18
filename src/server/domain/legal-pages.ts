export const LEGAL_PAGE_SLUGS = ["terms", "privacy", "refunds"] as const;
export type LegalPageSlug = (typeof LEGAL_PAGE_SLUGS)[number];

export const LEGAL_BODY_MAX = 50_000;

/**
 * The templates mark what the admin must fill in, and their review note, with
 * [[double brackets]]. Text that still has any is not ready for visitors.
 */
export function hasUnfinishedParts(body: string): boolean {
  return body.includes("[[");
}
