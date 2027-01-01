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
/**
 * A name, its picture for chats, the form of a report, where visits are
 * counted, the picture or the booking form of one of its parts, and for a
 * track its sound and where plays are counted. There is nothing else.
 */
const KNOWN =
  /^[A-Za-z0-9][A-Za-z0-9._-]*(?:\/(?:card|report|visit|(?:picture|booking|sound|heard)\/[A-Za-z0-9-]+))?$/;
/** No artist can have this name, so its route says what it says for every unknown one. */
const NOBODY = "-";

/**
 * The route that answers for a path such as /@nova, or null for every other
 * path. The rest of the path becomes part of another one, so only what an
 * artist page has goes along; "..", for one, would lead out of the folder.
 */
export function artistPageRoute(pathname: string): string | null {
  if (!ARTIST_PAGE_PATH.test(pathname)) return null;
  const rest = pathname.replace(ARTIST_PAGE_PATH, "");
  return `${ARTIST_PAGE_FOLDER}/${KNOWN.test(rest) ? rest : NOBODY}`;
}

export type ArtistPageRouteKind = ListenRouteKind;

/** For each address on the internet and minute, as on listening pages but counted apart. */
export const ARTIST_PAGE_RATE_LIMITS: Record<ArtistPageRouteKind, RateLimitRule> = {
  page: LISTEN_RATE_LIMITS.page,
  action: LISTEN_RATE_LIMITS.action,
  beacon: LISTEN_RATE_LIMITS.beacon,
  media: LISTEN_RATE_LIMITS.media,
};

export function artistPageRouteKind(method: string, pathname: string): ArtistPageRouteKind {
  if (method !== "GET" && method !== "HEAD") {
    // Apart from the rest: a visit must not use up what a booking or a report may ask.
    return /^\/[^/]+\/(?:visit$|heard\/)/.test(pathname) ? "beacon" : "action";
  }
  // The picture for chats is work for the server, and nobody needs many.
  if (/^\/[^/]+\/card$/.test(pathname)) return "action";
  return /^\/[^/]+\/(?:picture|sound)\//.test(pathname) ? "media" : "page";
}

/** Nothing from another host, and only the one style sheet and the one script that we wrote. */
export const artistPageCsp = (nonce: string, { hasSound = false } = {}): string =>
  [
    "default-src 'none'",
    `script-src 'nonce-${nonce}'`,
    `style-src 'nonce-${nonce}'`,
    "img-src 'self'",
    ...(hasSound ? ["media-src 'self'"] : []),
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
