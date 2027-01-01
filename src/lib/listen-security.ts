import type { RateLimitRule } from "./rate-limit";
import { SOUNDCLOUD_WIDGET_ORIGIN } from "./soundcloud-widget";

/** Every recipient-facing route lives under this prefix. */
export const LISTEN_PATH_PREFIX = "/l/";

/** Each person's catalog page lives here, with the same protections. */
export const CATALOG_PATH_PREFIX = "/c/";

/** How the proxy hands this response's CSP nonce to the page that renders it. */
export const NONCE_HEADER = "x-nonce";

export type ListenRouteKind = "page" | "action" | "beacon" | "media";

/**
 * Per client IP and minute, counted in memory by the proxy (one process, reset
 * on restart). A page load costs one `page` hit; playback costs a few `beacon`
 * hits a minute; seeking in proxied audio makes many small `media` requests.
 * Documented in SECURITY.md.
 */
export const LISTEN_RATE_LIMITS: Record<ListenRouteKind, RateLimitRule> = {
  page: { limit: 60, windowMs: 60_000 },
  action: { limit: 20, windowMs: 60_000 },
  beacon: { limit: 120, windowMs: 60_000 },
  media: { limit: 600, windowMs: 60_000 },
};

const MEDIA_ROUTE = /^\/[lc]\/[^/]+\/(?:audio|artwork|download(?:\/file)?)\/?$/;
const BEACON_ROUTE = /^\/[lc]\/[^/]+\/beacon\/?$/;

export function listenRouteKind(method: string, pathname: string): ListenRouteKind {
  const reading = method === "GET" || method === "HEAD";
  if (BEACON_ROUTE.test(pathname) && !reading) return "beacon";
  if (MEDIA_ROUTE.test(pathname) && reading) return "media";
  return reading ? "page" : "action";
}

/**
 * Strict CSP for listening pages: scripts only with this response's nonce (and
 * what they load), and nothing third-party except the SoundCloud widget. Audio
 * and artwork are proxied, so media and images stay on this origin.
 */
export function listeningPageCsp(nonce: string, { dev }: { dev: boolean }): string {
  return [
    "default-src 'self'",
    // The origin is a fallback for browsers without 'strict-dynamic'; newer
    // ones ignore it and require the nonce. React needs eval only in dev.
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' ${SOUNDCLOUD_WIDGET_ORIGIN}${dev ? " 'unsafe-eval'" : ""}`,
    `style-src 'self' ${dev ? "'unsafe-inline'" : `'nonce-${nonce}'`}`,
    "img-src 'self' data: blob:",
    "media-src 'self'",
    "connect-src 'self'",
    `frame-src ${SOUNDCLOUD_WIDGET_ORIGIN}`,
    "font-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}

/** Sent with every listening response, pages and media alike, except what a page with a form changes. */
export const LISTEN_RESPONSE_HEADERS: Readonly<Record<string, string>> = {
  // The URL holds the token: never hand it to another site.
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow, noarchive",
  "X-Content-Type-Options": "nosniff",
};

const PAGE_WITH_FORM = /^\/(?:[lc]\/[^/]+\/opt-out|join\/[^/]+)\/?$/;

/**
 * An opt-out page and an invitation name their origin to this server. Until
 * their scripts are there the browser sends the form by itself, and under
 * "no-referrer" it does so with `Origin: null`, which Next.js refuses. Other
 * sites still get nothing.
 */
export const listenResponseHeaders = (pathname: string): Readonly<Record<string, string>> =>
  PAGE_WITH_FORM.test(pathname)
    ? { ...LISTEN_RESPONSE_HEADERS, "Referrer-Policy": "same-origin" }
    : LISTEN_RESPONSE_HEADERS;

/** Shared track reports (`/r/[token]`): read-only, so stricter still. */
export const REPORT_PATH_PREFIX = "/r/";

/** Nothing third-party at all, and no frames. */
const ownPageCsp = (
  nonce: string,
  { dev, media, forms }: { dev: boolean; media: string; forms: string },
): string =>
  [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    `style-src 'self' ${dev ? "'unsafe-inline'" : `'nonce-${nonce}'`}`,
    "img-src 'self' data:",
    `media-src ${media}`,
    "connect-src 'self'",
    "frame-src 'none'",
    "font-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    `form-action ${forms}`,
    "frame-ancestors 'none'",
  ].join("; ");

/** Shared reports have no media and no form. Images only from this origin (the artist's picture). */
export const reportPageCsp = (nonce: string, { dev }: { dev: boolean }): string =>
  ownPageCsp(nonce, { dev, media: "'none'", forms: "'none'" });

/**
 * An invitation to a private pool. Its form leads into the pool without a new
 * document, so this also holds there, and lets LinkTrack's own sound through.
 */
export const joinPageCsp = (nonce: string, { dev }: { dev: boolean }): string =>
  ownPageCsp(nonce, { dev, media: "'self' blob:", forms: "'self'" });
