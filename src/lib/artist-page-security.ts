import { LISTEN_RATE_LIMITS, type ListenRouteKind } from "./listen-security";
import type { RateLimitRule } from "./rate-limit";

/*
 * The public pages of artists, linktrack.app/@name (ADR-0010). A folder of
 * the App Router cannot start with an at sign, which means something else
 * there, so src/proxy.ts leads these addresses to the routes in this folder.
 */
export const ARTIST_PAGE_FOLDER = "/artist-page";

/** Some browsers and apps write the at sign as %40. */
const ARTIST_PAGE_PATH = /^\/(?:@|%40)(?=.)/i;

/** The route that answers for a path such as /@nova, or null for every other path. */
export const artistPageRoute = (pathname: string): string | null =>
  ARTIST_PAGE_PATH.test(pathname)
    ? pathname.replace(ARTIST_PAGE_PATH, `${ARTIST_PAGE_FOLDER}/`)
    : null;

export type ArtistPageRouteKind = Exclude<ListenRouteKind, "beacon">;

/** For each address on the internet and minute, as on listening pages but counted apart. */
export const ARTIST_PAGE_RATE_LIMITS: Record<ArtistPageRouteKind, RateLimitRule> = {
  page: LISTEN_RATE_LIMITS.page,
  action: LISTEN_RATE_LIMITS.action,
  media: LISTEN_RATE_LIMITS.media,
};

export function artistPageRouteKind(method: string, pathname: string): ArtistPageRouteKind {
  if (method !== "GET" && method !== "HEAD") return "action";
  return /^\/[^/]+\/picture\//.test(pathname) ? "media" : "page";
}

/** Nothing from another host, and only the one style sheet and the one script that we wrote. */
export const artistPageCsp = (nonce: string): string =>
  [
    "default-src 'none'",
    `script-src 'nonce-${nonce}'`,
    `style-src 'nonce-${nonce}'`,
    "img-src 'self'",
    "font-src 'self'",
    "connect-src 'self'",
    "form-action 'self'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
  ].join("; ");

export const ARTIST_PAGE_HEADERS: Readonly<Record<string, string>> = {
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  // A release that is taken back has to go at the next look.
  "Cache-Control": "private, no-cache",
};
