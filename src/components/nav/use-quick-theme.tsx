"use client";

import { useOptimistic, useState, useTransition, type ReactNode } from "react";
import { chooseThemeAction } from "@/app/theme.css/actions";
import { askServer } from "@/components/press-notice";
import type { AppTheme } from "@/server/domain/app-theme";
import { APP_THEME_STYLESHEET, SCHEME_THEMES } from "@/server/domain/site-theme";

const isQuick = (theme: AppTheme) => Object.values(SCHEME_THEMES).includes(theme as never);

/** The theme on the screen, by the name that its stylesheet gives it. */
const themeOnScreen = () =>
  (getComputedStyle(document.documentElement).getPropertyValue("--app-theme").trim() ||
    null) as AppTheme | null;

export interface QuickTheme {
  /** Looks again which theme the page has. Call it when the choice comes into view. */
  look: () => void;
  picked: AppTheme | null;
  /** The account's theme that is neither of the two quick ones, so that there is a way back to it. */
  other: AppTheme | null;
  choose: (theme: AppTheme) => void;
}

/** A choice of theme that is saved and shown at once, and its stylesheet. Show both. */
export function useQuickTheme(): { theme: QuickTheme; stylesheet: ReactNode } {
  const [shown, setShown] = useState<AppTheme | null>(null);
  const [other, setOther] = useState<AppTheme | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [picked, pick] = useOptimistic(shown);
  const [, startChange] = useTransition();
  return {
    theme: {
      look: () => {
        const now = themeOnScreen();
        setShown(now);
        if (now !== null && !isQuick(now)) setOther(now);
      },
      picked,
      other,
      choose: (theme) =>
        startChange(async () => {
          pick(theme);
          const asked = await askServer(() => chooseThemeAction(theme));
          if (!asked.reached || !asked.answer) return;
          startChange(() => {
            setShown(theme);
            setSavedAt(Date.now());
          });
        }),
    },
    stylesheet:
      savedAt === null ? null : (
        // Asked for after the save, so it comes after the one the page loaded with and wins.
        <link
          rel="stylesheet"
          href={`${APP_THEME_STYLESHEET}?saved=${savedAt}`}
          precedence="app-theme"
        />
      ),
  };
}
