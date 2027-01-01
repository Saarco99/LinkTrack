import { NextResponse, type NextRequest } from "next/server";
import { noticePathOr } from "./notice-paths";

/*
 * The way from a notification to its page (ADR-0009). A notification also
 * arrives when the sign-in has run out. Whoever presses it then signs in
 * first; the browser keeps which page it was, as for a shared address of the
 * pool (pool-link.ts), and Home sends them there. So it works for every way to
 * sign in, also with the second step and with Google.
 */

/** Only Home gets it, where every sign-in ends. */
export const NOTICE_COOKIE = { name: "linktrack-notice", path: "/dashboard" } as const;
/** Time to find a password. Whoever comes back tomorrow wants Home. */
export const NOTICE_KEPT_SECONDS = 60 * 60;

/** For Home, when somebody is signed in. Null for a request that goes on as it is. */
export function noticeLinkResponse(request: NextRequest): NextResponse | null {
  // The browser fetches links ahead: nobody has opened anything then.
  if (request.method !== "GET" || request.headers.has("next-router-prefetch")) return null;
  const kept = request.cookies.get(NOTICE_COOKIE.name)?.value;
  if (kept === undefined) return null;
  const path = noticePathOr(kept);
  const response =
    path === null || path === "/dashboard"
      ? NextResponse.next()
      : NextResponse.redirect(new URL(path, request.url));
  response.cookies.delete(NOTICE_COOKIE);
  return response;
}
