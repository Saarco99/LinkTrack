import { randomBytes } from "node:crypto";
import { getLocale, getTranslations } from "next-intl/server";
import { artistPageDocument } from "@/components/artist-page/document";
import { missingPageDocument } from "@/components/artist-page/missing";
import { pageTextsOf } from "@/components/artist-page/texts";
import { getDirection } from "@/i18n/config";
import { ARTIST_PAGE_HEADERS, artistPageCsp } from "@/lib/artist-page-security";
import { env } from "@/lib/env";
import { pagePath } from "@/server/domain/artist-page/view";
import type { PublicPage } from "@/server/services/artist-pages";

const NOINDEX = { "X-Robots-Tag": "noindex, nofollow, noarchive" };

function htmlResponse(
  write: (nonce: string) => string,
  init: { status: number; headers?: Record<string, string> },
): Response {
  const nonce = randomBytes(16).toString("base64");
  return new Response(write(nonce), {
    status: init.status,
    headers: {
      ...ARTIST_PAGE_HEADERS,
      ...init.headers,
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": artistPageCsp(nonce),
    },
  });
}

/** The page, with the address for bookings for the one who just asked for it. */
export async function pageResponse(
  page: PublicPage,
  booking: { partId: string; email: string } | null = null,
): Promise<Response> {
  const [locale, t] = await Promise.all([getLocale(), getTranslations("artistPage.page")]);
  return htmlResponse(
    (nonce) =>
      artistPageDocument(page.view, {
        texts: pageTextsOf(t, locale),
        now: new Date(),
        dir: getDirection(locale),
        visit: { nonce, origin: new URL(env().APP_URL).origin, listed: page.listed },
        booking,
      }),
    {
      status: 200,
      headers: {
        ...(page.listed ? {} : NOINDEX),
        ...(booking ? { ...NOINDEX, "Cache-Control": "no-store" } : {}),
      },
    },
  );
}

/** The same answer for an address nobody has and for a page that may not be seen now. */
export async function missingPage(): Promise<Response> {
  const [locale, t] = await Promise.all([getLocale(), getTranslations("notFound")]);
  const texts = { title: t("title"), body: t("body"), home: t("home") };
  return htmlResponse(
    (nonce) => missingPageDocument({ texts, locale, dir: getDirection(locale), nonce }),
    { status: 404, headers: NOINDEX },
  );
}

/** To the page under its address of now. Not for good: an artist can change it again. */
export const toPage = (address: string, status: 303 | 307 = 307): Response =>
  new Response(null, {
    status,
    headers: { ...ARTIST_PAGE_HEADERS, ...NOINDEX, Location: pagePath(address) },
  });
