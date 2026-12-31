import { getSessionCookie } from "better-auth/cookies";
import { connection, type NextRequest } from "next/server";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { getAuth } from "@/server/auth/auth";
import { AUTH_COOKIE_PREFIX } from "@/server/auth/constants";
import { appearanceCss, visitorAppearance, type Appearance } from "@/server/domain/app-theme";
import {
  SITE_THEME_CHOSEN,
  SITE_THEME_COOKIE,
  siteThemeCookie,
  siteThemeOf,
} from "@/server/domain/site-theme";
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
  const chosen = siteThemeOf(request.cookies.get(SITE_THEME_COOKIE)?.value);
  const visitor = visitorAppearance(chosen);
  const css = appearanceCss(account ?? visitor, account === null);
  const headers = new Headers({
    "Content-Type": "text/css; charset=utf-8",
    // Never kept: a browser uses a kept copy without asking when somebody comes
    // back to a page, and the theme may be another one by then.
    "Cache-Control": "private, no-store",
  });
  // Right after a choice. Safari deletes what a script put in a cookie after
  // 7 days, and leaves alone what the server sends.
  if (chosen && request.nextUrl.searchParams.has(SITE_THEME_CHOSEN)) {
    headers.append("Set-Cookie", siteThemeCookie(chosen, env().APP_URL.startsWith("https:")));
  }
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
