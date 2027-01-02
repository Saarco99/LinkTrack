import { connection } from "next/server";
import { getTranslations } from "next-intl/server";
import { logger } from "@/lib/logger";
import type { LegalPageSlug } from "@/server/domain/legal-pages";
import { publishedLegalSlugs } from "@/server/repositories/legal-pages";

/**
 * Links to the terms and refund pages, once an admin has published them. Each
 * opens a whole new document: the strict CSP of an invitation must not stay
 * for the app.
 */
export async function PublishedLegalLinks({ className }: { className: string }) {
  await connection();
  const [t, published] = await Promise.all([
    getTranslations("legalPages.titles"),
    // Signing in must not depend on these links.
    publishedLegalSlugs().catch((error: unknown): LegalPageSlug[] => {
      logger.warn("could not read the published legal pages", { error });
      return [];
    }),
  ]);
  return published
    .filter((slug) => slug !== "privacy")
    .map((slug) => (
      <a key={slug} href={`/${slug}`} className={className}>
        {t(slug)}
      </a>
    ));
}
