import { NextResponse, type NextRequest } from "next/server";

/*
 * The address of an invitation to a private pool, `/join/<token>` (ADR-0012).
 * Somebody without an account presses "Join" and signs up first. Their browser
 * keeps which invitation it was, and the first page after signing in leads
 * back to it. Nobody is in a pool before they press the button on that page.
 */

export const JOIN_PATH_PREFIX = "/join/";

/** On every path: signing in ends on Home for an artist and in the pool for a listener. */
export const JOIN_COOKIE = { name: "linktrack-invitation", path: "/" } as const;
/** Time to confirm an email address. */
export const JOIN_KEPT_SECONDS = 24 * 60 * 60;

/** The shape of a token (server/crypto/tokens.ts), so that no cookie leads anywhere else. */
const TOKEN = /^[A-Za-z0-9_-]{22}$/;

/** For Home and the pool, when somebody is signed in. Null for a request that goes on as it is. */
export function joinLinkResponse(request: NextRequest): NextResponse | null {
  // The browser fetches links ahead: nobody has opened anything then.
  if (request.method !== "GET" || request.headers.has("next-router-prefetch")) return null;
  const kept = request.cookies.get(JOIN_COOKIE.name)?.value;
  if (kept === undefined) return null;
  const response = TOKEN.test(kept)
    ? NextResponse.redirect(new URL(`${JOIN_PATH_PREFIX}${kept}`, request.url))
    : NextResponse.next();
  response.cookies.delete(JOIN_COOKIE);
  return response;
}
