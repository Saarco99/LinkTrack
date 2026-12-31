import { NextResponse, type NextRequest } from "next/server";

/*
 * A shared address of the pool, `/pool?track=…` (ADR-0008, section 7). Somebody
 * who is not signed in joins or signs in first; their browser keeps which
 * track it was, and the pool opens with it afterwards.
 */

/** Holds the id that was in the address, and nothing about the person. */
const COOKIE = "linktrack-pool-track";
const KEPT_SECONDS = 24 * 60 * 60;
const ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const idOr = (value: string | null | undefined): string | null =>
  value && ID.test(value) ? value : null;

/** Null for a request that goes on as it is. */
export function poolLinkResponse(request: NextRequest, signedIn: boolean): NextResponse | null {
  // The browser fetches links ahead: nobody has opened anything then.
  if (request.method !== "GET" || request.headers.has("next-router-prefetch")) return null;
  const asked = idOr(request.nextUrl.searchParams.get("track"));
  if (!signedIn) {
    if (asked === null) return null;
    const response = NextResponse.redirect(new URL("/sign-up/listener?shared=1", request.url));
    response.cookies.set(COOKIE, asked, {
      httpOnly: true,
      maxAge: KEPT_SECONDS,
      path: "/pool",
      sameSite: "lax",
      secure: request.headers.get("x-forwarded-proto") === "https",
    });
    return response;
  }
  const kept = request.cookies.get(COOKIE)?.value;
  if (kept === undefined) return null;
  const id = asked === null ? idOr(kept) : null;
  const response =
    id === null
      ? NextResponse.next()
      : NextResponse.redirect(new URL(`/pool?track=${id}`, request.url));
  response.cookies.delete({ name: COOKIE, path: "/pool" });
  return response;
}
