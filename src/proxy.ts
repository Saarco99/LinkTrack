import { getSessionCookie } from "better-auth/cookies";
import { NextResponse, type NextRequest } from "next/server";
import { clientIpFrom } from "@/lib/client-ip";
import {
  CATALOG_PATH_PREFIX,
  LISTEN_PATH_PREFIX,
  LISTEN_RATE_LIMITS,
  LISTEN_RESPONSE_HEADERS,
  listeningPageCsp,
  listenRouteKind,
  NONCE_HEADER,
  REPORT_PATH_PREFIX,
  reportPageCsp,
  type ListenRouteKind,
} from "@/lib/listen-security";
import { noticeLinkResponse } from "@/lib/notice-link";
import { poolLinkResponse } from "@/lib/pool-link";
import { createRateLimiter, type RateLimiter } from "@/lib/rate-limit";
import { AUTH_COOKIE_PREFIX } from "@/server/auth/constants";

const listenLimiters = Object.fromEntries(
  Object.entries(LISTEN_RATE_LIMITS).map(([kind, rule]) => [kind, createRateLimiter(rule)]),
) as Record<ListenRouteKind, RateLimiter>;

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
 * Shared track reports get the same treatment, with a CSP that allows no
 * third party at all. They count against the same per-IP page budget.
 */
function reportRequest(request: NextRequest): NextResponse {
  const reading = request.method === "GET" || request.method === "HEAD";
  return recipientRequest(request, reading ? "page" : "action", reportPageCsp);
}

function recipientRequest(
  request: NextRequest,
  kind: ListenRouteKind,
  cspFor: (nonce: string, options: { dev: boolean }) => string,
): NextResponse {
  const ip = clientIpFrom(request.headers) ?? "unknown";
  const limit = listenLimiters[kind].hit(ip);
  if (!limit.allowed) {
    return new NextResponse(null, {
      status: 429,
      headers: {
        ...LISTEN_RESPONSE_HEADERS,
        "Retry-After": String(limit.retryAfterSeconds),
        "Cache-Control": "no-store",
      },
    });
  }

  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const csp = cspFor(nonce, { dev: process.env.NODE_ENV === "development" });
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("Content-Security-Policy", csp);
  requestHeaders.set(NONCE_HEADER, nonce);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", csp);
  for (const [name, value] of Object.entries(LISTEN_RESPONSE_HEADERS)) {
    response.headers.set(name, value);
  }
  return response;
}

export function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname;
  if (path.startsWith(LISTEN_PATH_PREFIX) || path.startsWith(CATALOG_PATH_PREFIX)) {
    return listeningRequest(request);
  }
  if (request.nextUrl.pathname.startsWith(REPORT_PATH_PREFIX)) return reportRequest(request);
  const signedIn = Boolean(getSessionCookie(request, { cookiePrefix: AUTH_COOKIE_PREFIX }));
  // The pool's pages check who may be there, and whether there is a pool.
  if (path === "/pool") return poolLinkResponse(request, signedIn) ?? NextResponse.next();
  // Cheap redirect for signed-out visitors. It only checks that a session cookie
  // exists; requireMember() validates the session on the server.
  if (!signedIn) {
    return NextResponse.redirect(new URL("/sign-in", request.url));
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
  ],
};
