import "server-only";
import type { Metadata } from "next";
import { connection } from "next/server";
import { getTranslations } from "next-intl/server";
import { env } from "./env";

/** public/linktrack-share.png: the picture that apps show next to a shared link. */
const SHARE_PICTURE = { url: "/linktrack-share.png", width: 1200, height: 630 };

interface PublicPageWords {
  path: `/${string}`;
  title: string;
  /** What the page is about, for search results and link previews. */
  description?: string;
}

/**
 * What search engines and link previews see of a public page. Only for pages
 * that anyone may find: listening pages, catalogs and shared reports stay out
 * of both, so none of this belongs in the root layout, which they inherit.
 */
export async function publicMetadata(page: PublicPageWords): Promise<Metadata> {
  // The site's address is not known when the Docker image is built.
  await connection();
  const t = await getTranslations("metadata");
  const { path, title, description = t("description") } = page;
  const images = [{ ...SHARE_PICTURE, alt: t("shareAlt") }];
  return {
    metadataBase: new URL(env().APP_URL),
    title,
    description,
    alternates: { canonical: path },
    openGraph: { type: "website", siteName: t("title"), url: path, title, description, images },
    twitter: { card: "summary_large_image", title, description, images },
  };
}
