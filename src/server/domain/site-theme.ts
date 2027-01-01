import type { AppTheme } from "./app-theme";

/*
 * What the choice between light and dark needs. Apart from the themes
 * (app-theme.ts), whose palettes and checks no visitor should have to load.
 */

export type ColorScheme = "light" | "dark";

/**
 * The theme behind light and behind dark, wherever somebody picks one of the
 * two: on the public pages, and in the menu behind the picture.
 */
export const SCHEME_THEMES = {
  light: "daylight",
  dark: "studio",
} as const satisfies Record<ColorScheme, AppTheme>;

/** Where the person's theme is served (src/app/theme.css/route.ts). */
export const APP_THEME_STYLESHEET = "/theme.css";

/**
 * Light or dark for a visitor without an account, kept by their browser alone.
 * An artist who signs up gets it as the account's first theme
 * (server/auth/auth.ts); from then on only the account counts.
 */
export const SITE_THEME_COOKIE = "linktrack_site_theme";
/** In the address of the stylesheet right after a choice. */
export const SITE_THEME_CHOSEN = "chosen";
const SITE_THEME_SECONDS = 365 * 24 * 60 * 60;

/** What a browser remembered; null for nothing, and for anything else a cookie may hold. */
export const siteThemeOf = (cookie: string | null | undefined): ColorScheme | null =>
  cookie === "light" || cookie === "dark" ? cookie : null;

/** What the browser is told to remember. */
export function siteThemeCookie(scheme: ColorScheme, secure: boolean): string {
  return `${SITE_THEME_COOKIE}=${scheme}; Path=/; Max-Age=${SITE_THEME_SECONDS}; SameSite=Lax${secure ? "; Secure" : ""}`;
}
