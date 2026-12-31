"use client";

import { useEffect, useState } from "react";
import { PixelIcon } from "@/components/pixel/icons";
import {
  APP_THEME_STYLESHEET,
  SITE_THEME_CHOSEN,
  siteThemeCookie,
  type ColorScheme,
} from "@/server/domain/site-theme";

/**
 * Light or dark, for visitors without an account. The stylesheet at /theme.css
 * shows the icon and name of the other one, so both are right before any
 * script runs, and hides the button from people whose account has a theme.
 */
export function SiteThemeSwitch({
  labels,
}: {
  labels: { toLight: string; toDark: string; nowLight: string; nowDark: string };
}) {
  const [chosen, setChosen] = useState<{ scheme: ColorScheme; at: number } | null>(null);

  // A page that was left stays in memory: back on it, an old announcement could be wrong.
  useEffect(() => () => setChosen(null), []);

  const change = () => {
    // What the page shows, because the other public pages have a button of their own.
    const shown = getComputedStyle(document.documentElement).colorScheme;
    const scheme = shown === "light" ? "dark" : "light";
    document.cookie = siteThemeCookie(scheme, window.location.protocol === "https:");
    setChosen({ scheme, at: Date.now() });
  };

  return (
    <>
      <button
        type="button"
        onClick={change}
        className="theme-switch size-9 pointer-coarse:size-11 shrink-0 items-center justify-center rounded-sm text-muted-foreground hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
      >
        <span className="offer-light">
          <PixelIcon name="sun" className="size-5" />
          <span className="sr-only">{labels.toLight}</span>
        </span>
        <span className="offer-dark">
          <PixelIcon name="moon" className="size-5" />
          <span className="sr-only">{labels.toDark}</span>
        </span>
      </button>
      <span role="status" className="sr-only">
        {chosen ? (chosen.scheme === "light" ? labels.nowLight : labels.nowDark) : null}
      </span>
      {chosen ? (
        // Asked for after the choice, so it comes after the one the page loaded with and wins.
        <link
          rel="stylesheet"
          href={`${APP_THEME_STYLESHEET}?${SITE_THEME_CHOSEN}=${chosen.at}`}
          precedence="app-theme"
        />
      ) : null}
    </>
  );
}
