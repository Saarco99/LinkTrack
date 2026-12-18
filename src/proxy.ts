import { getSessionCookie } from "better-auth/cookies";
import { NextResponse, type NextRequest } from "next/server";
import { clientIpFrom } from "@/lib/client-ip";
import {
  LISTEN_PATH_PREFIX,
  LISTEN_RATE_LIMITS,
  LISTEN_RESPONSE_HEADERS,
  listeningPageCsp,
  listenRouteKind,
  type ListenRouteKind,
} from "@/lib/listen-security";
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
  const kind = listenRouteKind(request.method, request.nextUrl.pathname);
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
  const csp = listeningPageCsp(nonce, { dev: process.env.NODE_ENV === "development" });
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("Content-Security-Policy", csp);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", csp);
  for (const [name, value] of Object.entries(LISTEN_RESPONSE_HEADERS)) {
    response.headers.set(name, value);
  }
  return response;
}

export function proxy(request: NextRequest) {
  if (request.nextUrl.pathname.startsWith(LISTEN_PATH_PREFIX)) return listeningRequest(request);
  // Cheap redirect for signed-out visitors. It only checks that a session cookie
  // exists; requireMember() validates the session on the server.
  if (!getSessionCookie(request, { cookiePrefix: AUTH_COOKIE_PREFIX })) {
    return NextResponse.redirect(new URL("/sign-in", request.url));
  }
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
    "/l/:path*",
  ],
};
