import { createHash } from "node:crypto";
import { getSessionCookie } from "better-auth/cookies";
import { connection, type NextRequest } from "next/server";
import { etagMatches } from "@/lib/etag";
import { logger } from "@/lib/logger";
import { getAuth } from "@/server/auth/auth";
import { AUTH_COOKIE_PREFIX } from "@/server/auth/constants";
import { appearanceCss, visitorAppearance, type Appearance } from "@/server/domain/app-theme";
import { SITE_THEME_COOKIE } from "@/server/domain/site-theme";
import { getAppearance } from "@/server/repositories/appearance";

/**
 * The signed-in person's theme as a stylesheet. The root layout links it from
 * every page's static shell, so the right colours are there before the first
 * paint, with or without JavaScript, and no page has to read the session to
 * render. Signed out, it is what this browser chose on the public pages, light
 * or dark; on any problem, too. Recipient pages carry
 * `data-own-look`, which the rule leaves alone (domain/app-theme.ts).
 */
export async function GET(request: NextRequest) {
  await connection();
  const account = await accountAppearance(request);
  const visitor = visitorAppearance(request.cookies.get(SITE_THEME_COOKIE)?.value);
  const css = appearanceCss(account ?? visitor, account === null);
  const etag = `"${createHash("sha256").update(css).digest("base64url").slice(0, 22)}"`;
  const headers = {
    "Content-Type": "text/css; charset=utf-8",
    // Asked again on every page load, so a change on another device shows up there.
    "Cache-Control": "private, no-cache",
    ETag: etag,
    Vary: "Cookie",
  };
  if (etagMatches(request.headers.get("if-none-match"), etag))
    return new Response(null, { status: 304, headers });
  return new Response(css, { headers });
}

/** The signed-in person's theme, or null for a visitor. */
async function accountAppearance(request: NextRequest): Promise<Appearance | null> {
  // Most visitors of the public pages have no session: no database work for them.
  if (!getSessionCookie(request, { cookiePrefix: AUTH_COOKIE_PREFIX })) return null;
  try {
    // Loading a stylesheet is not activity: it must not keep an idle session alive.
    const session = await getAuth().api.getSession({
      headers: request.headers,
      query: { disableRefresh: true },
    });
    return session ? await getAppearance(session.user.id) : null;
  } catch (error) {
    logger.error("could not read the app theme", { component: "web", error });
    return null;
  }
}
