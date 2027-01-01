import { randomBytes } from "node:crypto";
import { getLocale, getTranslations } from "next-intl/server";
import { artistPageDocument } from "@/components/artist-page/document";
import { missingPageDocument } from "@/components/artist-page/missing";
import {
  reportDocument,
  reportSentDocument,
  type ReportForm,
} from "@/components/artist-page/report";
import { pageTextsOf } from "@/components/artist-page/texts";
import { getDirection } from "@/i18n/config";
import { ARTIST_PAGE_HEADERS, artistPageCsp } from "@/lib/artist-page-security";
import { env } from "@/lib/env";
import { pagePath, reportPath } from "@/server/domain/artist-page/view";
import { cardPath, type PublicPage } from "@/server/services/artist-pages";

const NOINDEX = { "X-Robots-Tag": "noindex, nofollow, noarchive" };

function htmlResponse(
  write: (nonce: string) => string,
  init: { status: number; headers?: Record<string, string>; hasSound?: boolean },
): Response {
  const nonce = randomBytes(16).toString("base64");
  return new Response(write(nonce), {
    status: init.status,
    headers: {
      ...ARTIST_PAGE_HEADERS,
      ...init.headers,
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": artistPageCsp(nonce, init),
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
        visit: {
          nonce,
          origin: new URL(env().APP_URL).origin,
          listed: page.listed,
          card: cardPath(page),
        },
        booking,
      }),
    {
      status: 200,
      hasSound: page.view.parts.some((part) => part.kind === "listen"),
      headers: {
        ...(page.listed ? {} : NOINDEX),
        ...(booking ? { ...NOINDEX, "Cache-Control": "no-store" } : {}),
      },
    },
  );
}

/** The same answer for an address nobody has and for a page that may not be seen now. */
export async function missingPage(): Promise<Response> {
  const [page, t] = await Promise.all([plainPage(), getTranslations("notFound")]);
  const texts = { title: t("title"), body: t("body"), home: t("home") };
  return htmlResponse(
    (nonce) => missingPageDocument({ ...page, title: texts.title, nonce }, texts),
    {
      status: 404,
      headers: NOINDEX,
    },
  );
}

async function plainPage() {
  const locale = await getLocale();
  return { locale, dir: getDirection(locale) };
}

/** The form of a report, empty or with what stood in it. */
export async function reportFormPage(
  form: Pick<ReportForm, "address" | "name"> & Partial<ReportForm>,
): Promise<Response> {
  const [page, t] = await Promise.all([plainPage(), getTranslations("artistPage.report")]);
  const { errors = {}, tooMany = false, values = { reason: "", words: "", email: "" } } = form;
  return htmlResponse(
    (nonce) =>
      reportDocument({ ...page, title: t("title"), nonce }, t, {
        ...form,
        errors,
        tooMany,
        values,
      }),
    {
      status: tooMany ? 429 : Object.keys(errors).length > 0 ? 400 : 200,
      headers: { ...NOINDEX, "Cache-Control": "no-store" },
    },
  );
}

export async function reportSentPage(address: string): Promise<Response> {
  const [page, t] = await Promise.all([plainPage(), getTranslations("artistPage.report")]);
  return htmlResponse(
    (nonce) => reportSentDocument({ ...page, title: t("sent.title"), nonce }, t, address),
    { status: 200, headers: NOINDEX },
  );
}

const redirectTo = (location: string, status: 303 | 307): Response =>
  new Response(null, {
    status,
    headers: { ...ARTIST_PAGE_HEADERS, ...NOINDEX, Location: location },
  });

/** To the page under its address of now. Not for good: an artist can change it again. */
export const toPage = (address: string, status: 303 | 307 = 307): Response =>
  redirectTo(pagePath(address), status);

/** To the form, or with "?sent" to the thanks. A reload there sends nothing again. */
export const toReport = (address: string, search: "" | "?sent" = ""): Response =>
  redirectTo(reportPath(address) + search, 303);
