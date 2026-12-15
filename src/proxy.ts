import { getSessionCookie } from "better-auth/cookies";
import { NextResponse, type NextRequest } from "next/server";
import { AUTH_COOKIE_PREFIX } from "@/server/auth/constants";

// Cheap redirect for signed-out visitors. It only checks that a session cookie
// exists; requireMember() validates the session on the server.
export function proxy(request: NextRequest) {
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
  ],
};
