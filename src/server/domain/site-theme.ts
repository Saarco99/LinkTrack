/*
 * What the light/dark button of the public pages needs. Apart from the themes
 * (app-theme.ts), whose palettes and checks no visitor should have to load.
 */

export type ColorScheme = "light" | "dark";

/** Where the person's theme is served (src/app/theme.css/route.ts). */
export const APP_THEME_STYLESHEET = "/theme.css";

/**
 * Light or dark for a visitor without an account, kept by their browser alone.
 * An artist who signs up gets it as the account's first theme
 * (server/auth/auth.ts); from then on only the account counts.
 */
export const SITE_THEME_COOKIE = "linktrack_site_theme";
const SITE_THEME_SECONDS = 365 * 24 * 60 * 60;

/** What the browser is told to remember. Anything but "light" reads as dark. */
export function siteThemeCookie(scheme: ColorScheme, secure: boolean): string {
  return `${SITE_THEME_COOKIE}=${scheme}; Path=/; Max-Age=${SITE_THEME_SECONDS}; SameSite=Lax${secure ? "; Secure" : ""}`;
}
