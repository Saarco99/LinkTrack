import type { MetadataRoute } from "next";
import { connection } from "next/server";
import { env } from "@/lib/env";
import { publishedLegalSlugs } from "@/server/repositories/legal-pages";
import { ANSWER_PAGES, shownAnswerPages } from "@/server/services/answer-pages";
import { isPersonalCopy } from "@/server/services/licence";

/** The public pages that exist on this server. Never anything private. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  await connection();
  const legal = await publishedLegalSlugs();
  const paths = [
    "/",
    "/features",
    "/guide",
    "/guide/email",
    ...(await shownAnswerPages()).map((key) => ANSWER_PAGES[key]),
    // A personal copy has no plans (ADR 0005).
    ...(isPersonalCopy() ? [] : ["/plans"]),
    // The privacy page has a built-in text; the others are not found until published.
    "/privacy",
    ...legal.filter((slug) => slug !== "privacy").map((slug) => `/${slug}`),
  ];
  return paths.map((path) => ({ url: new URL(path, env().APP_URL).href }));
}
