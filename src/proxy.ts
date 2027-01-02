import { getSessionCookie } from "better-auth/cookies";
import { NextResponse, type NextRequest } from "next/server";
import {
  ARTIST_PAGE_FOLDER,
  ARTIST_PAGE_HEADERS,
  ARTIST_PAGE_RATE_LIMITS,
  artistPageRoute,
  artistPageRouteKind,
  type ArtistPageRouteKind,
} from "@/lib/artist-page-security";
import { clientIpFrom } from "@/lib/client-ip";
import { env } from "@/lib/env";
import { JOIN_PATH_PREFIX, joinLinkResponse } from "@/lib/join-link";
import {
  CATALOG_PATH_PREFIX,
  joinPageCsp,
  LISTEN_PATH_PREFIX,
  LISTEN_RATE_LIMITS,
  listeningPageCsp,
  listenResponseHeaders,
  listenRouteKind,
  NONCE_HEADER,
  REPORT_PATH_PREFIX,
  reportPageCsp,
  type ListenRouteKind,
} from "@/lib/listen-security";
import { noticeLinkResponse } from "@/lib/notice-link";
import { poolLinkResponse } from "@/lib/pool-link";
import { createRateLimiter, type RateLimiter, type RateLimitRule } from "@/lib/rate-limit";
import { AUTH_COOKIE_PREFIX, TWO_FACTOR_COOKIE } from "@/server/auth/constants";

const limitersFor = <Kind extends string>(rules: Record<Kind, RateLimitRule>) =>
  Object.fromEntries(
    Object.entries<RateLimitRule>(rules).map(([kind, rule]) => [kind, createRateLimiter(rule)]),
  ) as Record<Kind, RateLimiter>;
const listenLimiters = limitersFor<ListenRouteKind>(LISTEN_RATE_LIMITS);
const artistPageLimiters = limitersFor<ArtistPageRouteKind>(ARTIST_PAGE_RATE_LIMITS);

/** The answer to an address on the internet that asked too often, or null. */
function tooManyRequests(
  limiter: RateLimiter,
  request: NextRequest,
  headers: Readonly<Record<string, string>>,
): NextResponse | null {
  const limit = limiter.hit(clientIpFrom(request.headers) ?? "unknown");
  if (limit.allowed) return null;
  return new NextResponse(null, {
    status: 429,
    headers: {
      ...headers,
      "Retry-After": String(limit.retryAfterSeconds),
      "Cache-Control": "no-store",
    },
  });
}

/**
 * Recipient-facing routes: a per-IP rate limit, then a strict CSP with a fresh
 * nonce. Next.js reads the nonce from the request's CSP header and puts it on
 * its own scripts (see the CSP guide in node_modules/next/dist/docs).
 */
function listeningRequest(request: NextRequest): NextResponse {
  return recipientRequest(
    request,
    listenRouteKind(request.method, request.nextUrl.pathname),
    listeningPageCsp,
  );
}

/**
 * Shared track reports and invitations to a private pool get the same
 * treatment, with a CSP that allows no third party at all. They count against
 * the same per-IP budgets.
 */
function ownPageRequest(
  request: NextRequest,
  cspFor: typeof reportPageCsp | typeof joinPageCsp,
): NextResponse {
  const reading = request.method === "GET" || request.method === "HEAD";
  return recipientRequest(request, reading ? "page" : "action", cspFor);
}

function recipientRequest(
  request: NextRequest,
  kind: ListenRouteKind,
  cspFor: (nonce: string, options: { dev: boolean }) => string,
): NextResponse {
  const headers = listenResponseHeaders(request.nextUrl.pathname);
  const refused = tooManyRequests(listenLimiters[kind], request, headers);
  if (refused) return refused;

  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const csp = cspFor(nonce, { dev: process.env.NODE_ENV === "development" });
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("Content-Security-Policy", csp);
  requestHeaders.set(NONCE_HEADER, nonce);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", csp);
  for (const [name, value] of Object.entries(headers)) {
    response.headers.set(name, value);
  }
  return response;
}

/**
 * /@name: a rate limit, then the routes of artist pages, which send their own
 * headers. While the pages are off there is no such address at all.
 */
function artistPageRequest(request: NextRequest, route: string): NextResponse {
  if (env().ARTIST_PAGES === "off") return NextResponse.next();
  const kind = artistPageRouteKind(request.method, request.nextUrl.pathname);
  const refused = tooManyRequests(artistPageLimiters[kind], request, ARTIST_PAGE_HEADERS);
  return refused ?? rewriteTo(request, route);
}

function rewriteTo(request: NextRequest, pathname: string): NextResponse {
  const url = request.nextUrl.clone();
  url.pathname = pathname;
  return NextResponse.rewrite(url);
}

export function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname;
  const artistPage = artistPageRoute(path);
  if (artistPage !== null) return artistPageRequest(request, artistPage);
  // The routes behind /@name have no address of their own. This path has no page.
  if (path.startsWith(ARTIST_PAGE_FOLDER)) return rewriteTo(request, ARTIST_PAGE_FOLDER);
  if (path.startsWith(LISTEN_PATH_PREFIX) || path.startsWith(CATALOG_PATH_PREFIX)) {
    return listeningRequest(request);
  }
  if (path.startsWith(REPORT_PATH_PREFIX)) return ownPageRequest(request, reportPageCsp);
  if (path.startsWith(JOIN_PATH_PREFIX)) return ownPageRequest(request, joinPageCsp);
  const signedIn = Boolean(getSessionCookie(request, { cookiePrefix: AUTH_COOKIE_PREFIX }));
  if (signedIn && (path === "/pool" || path === "/dashboard")) {
    const invited = joinLinkResponse(request);
    if (invited) return invited;
  }
  // The pool's pages check who may be there, and whether there is a pool.
  if (path === "/pool") return poolLinkResponse(request, signedIn) ?? NextResponse.next();
  // Cheap redirect for signed-out visitors. It only checks that a session cookie
  // exists; requireMember() validates the session on the server.
  if (!signedIn) {
    // Back from the app with the codes, perhaps through the Home Screen icon.
    const codeDue = Boolean(getSessionCookie(request, TWO_FACTOR_COOKIE));
    return NextResponse.redirect(new URL(codeDue ? "/two-factor" : "/sign-in", request.url));
  }
  if (path === "/dashboard") return noticeLinkResponse(request) ?? NextResponse.next();
  return NextResponse.next();
}

export const config = {
  matcher: [
    "/dashboard/:path*",
    "/settings/:path*",
    "/tracks/:path*",
    "/contacts/:path*",
    "/campaigns/:path*",
    "/leaks/:path*",
    "/pool",
    "/l/:path*",
    "/c/:path*",
    "/r/:path*",
    "/join/:path*",
    "/(@|%40)(.*)",
    "/artist-page/:path*",
  ],
};
