"use client";

import { useTranslations } from "next-intl";
import { useActionState, useId, useState, type CSSProperties } from "react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  accentSwatch,
  APP_ACCENTS,
  APP_THEME_STYLESHEET,
  APP_THEMES,
  appearanceVariables,
  lookOf,
  type AppAccent,
  type Appearance,
  type AppTheme,
} from "@/server/domain/app-theme";
import { saveAppearanceAction, type AppearanceState } from "./actions";

const idleState: AppearanceState = { status: "idle" };

const keyOf = ({ theme, accent, pixelFont }: Appearance) =>
  `${theme}.${accent ?? "theme"}.${pixelFont ? "pixel" : "plain"}`;

/**
 * Theme, accent and font, with a preview that follows every choice. The
 * choices are plain radios and a box in a form, so saving works before (or
 * without) JavaScript; the page then loads in the new theme.
 */
export function AppearanceSettings({ saved }: { saved: Appearance }) {
  const t = useTranslations("appearance");
  const [state, saveAction, saving] = useActionState(saveAppearanceAction, idleState);
  return (
    <form action={saveAction} className="flex flex-col gap-6">
      {/* A new saved choice starts the fields again from it. */}
      <AppearanceFields key={keyOf(saved)} saved={saved} />
      <div className="flex flex-wrap items-center gap-4">
        <Button type="submit" pending={saving}>
          {saving ? t("saving") : t("save")}
        </Button>
        <p role="status" className="text-sm text-success">
          {state.status === "saved" ? t("saved") : null}
        </p>
        {state.status === "error" ? (
          <p role="alert" className="text-sm text-destructive">
            {t(`errors.${state.error}`)}
          </p>
        ) : null}
      </div>
      {state.status === "saved" ? (
        // The stylesheet the page loaded with still has the old theme: this one,
        // asked for after the save, comes after it and wins.
        <link
          rel="stylesheet"
          href={`${APP_THEME_STYLESHEET}?saved=${state.savedAt}`}
          precedence="app-theme"
        />
      ) : null}
    </form>
  );
}

function AppearanceFields({ saved }: { saved: Appearance }) {
  const t = useTranslations("appearance");
  const [theme, setTheme] = useState<AppTheme>(saved.theme);
  const [accent, setAccent] = useState<AppAccent | null>(saved.accent);
  const [pixelFont, setPixelFont] = useState(saved.pixelFont);
  const choice: Appearance = { theme, accent, pixelFont };
  const ids = useId();

  return (
    // Below the wide layout, a flex column: the preview stays in view at the
    // bottom of the screen while the choices above it scroll (a grid row would
    // hold it in place).
    <div className="flex flex-col gap-8 lg:grid lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start">
      <div className="flex min-w-0 flex-col gap-8">
        <fieldset className="flex min-w-0 flex-col gap-3">
          <legend className="mb-3 font-pixel text-xl">{t("theme.heading")}</legend>
          <div className="grid grid-cols-2 gap-3 sm:gap-4">
            {APP_THEMES.map((id) => (
              <label
                key={id}
                className="group flex cursor-pointer flex-col overflow-hidden pixel-box border bg-card has-checked:pixel-box-lit has-focus-visible:ring-3 has-focus-visible:ring-ring/50"
              >
                <input
                  type="radio"
                  name="theme"
                  value={id}
                  defaultChecked={saved.theme === id}
                  onChange={() => setTheme(id)}
                  aria-labelledby={`${ids}-${id}-name`}
                  aria-describedby={`${ids}-${id}-description`}
                  className={cn("sr-only", CLEAR_OF_PREVIEW)}
                />
                <ThemeSwatch theme={id} />
                <span className="flex items-center justify-between gap-2 px-3 pt-3 font-pixel text-base">
                  <span id={`${ids}-${id}-name`}>{t(`themes.${id}.name`)}</span>
                  <span aria-hidden className="hidden text-success group-has-checked:inline">
                    ✓
                  </span>
                </span>
                <span
                  id={`${ids}-${id}-description`}
                  className="px-3 pt-1 pb-3 text-sm text-muted-foreground"
                >
                  {t(`themes.${id}.description`)}
                </span>
              </label>
            ))}
          </div>
        </fieldset>

        <fieldset className="flex min-w-0 flex-col gap-3" aria-describedby="accent-hint">
          <legend className="mb-1 font-pixel text-xl">{t("accent.heading")}</legend>
          <p id="accent-hint" className="text-sm text-muted-foreground">
            {t("accent.hint")}
          </p>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[null, ...APP_ACCENTS].map((id) => (
              <label
                key={id ?? "theme"}
                className="flex cursor-pointer items-center gap-2 pixel-box border px-3 py-2 text-sm has-checked:pixel-box-match has-focus-visible:ring-3 has-focus-visible:ring-ring/50"
              >
                <input
                  type="radio"
                  name="accent"
                  value={id ?? "theme"}
                  defaultChecked={saved.accent === id}
                  onChange={() => setAccent(id)}
                  className={cn("sr-only", CLEAR_OF_PREVIEW)}
                />
                <span
                  aria-hidden
                  className="size-5 shrink-0 border border-foreground/30"
                  style={{ backgroundColor: accentSwatch(theme, id) }}
                />
                {t(`accents.${id ?? "theme"}`)}
              </label>
            ))}
          </div>
        </fieldset>

        <fieldset className="flex min-w-0 flex-col gap-3">
          <legend className="mb-1 font-pixel text-xl">{t("font.heading")}</legend>
          {lookOf(theme) === "smooth" ? (
            <p className="text-sm text-muted-foreground">
              {t("font.smooth", { theme: t(`themes.${theme}.name`) })}
            </p>
          ) : null}
          {/* Hidden, not removed: the choice is still sent and kept for the pixel themes. */}
          <label
            hidden={lookOf(theme) === "smooth"}
            className="flex cursor-pointer items-start gap-3"
          >
            <input
              type="checkbox"
              name="pixelFont"
              value="on"
              defaultChecked={saved.pixelFont}
              onChange={(event) => setPixelFont(event.currentTarget.checked)}
              aria-describedby="pixel-font-hint"
              className={cn("mt-0.5 size-4 shrink-0 accent-primary", CLEAR_OF_PREVIEW)}
            />
            <span className="flex flex-col gap-1">
              <span>{t("font.pixel")}</span>
              <span id="pixel-font-hint" className="text-sm text-muted-foreground">
                {t("font.hint")}
              </span>
            </span>
          </label>
        </fieldset>
      </div>

      <section
        aria-labelledby="appearance-preview"
        className="sticky bottom-[calc(3.5rem+env(safe-area-inset-bottom)+var(--dock-space))] z-10 flex flex-col gap-2 border-t border-border bg-background pt-3 pb-2 md:bottom-(--dock-space) lg:top-6 lg:bottom-auto lg:gap-3 lg:border-t-0 lg:bg-transparent lg:pt-0 lg:pb-0"
      >
        <h2 id="appearance-preview" className="font-pixel text-xl">
          {t("preview.heading")}
        </h2>
        <ThemePreview appearance={choice} />
      </section>
    </div>
  );
}

/** A choice that gets focus scrolls clear of the preview held at the bottom of the screen. */
const CLEAR_OF_PREVIEW = "max-lg:scroll-mb-[calc(26rem+var(--dock-space))]";

const styleOf = (appearance: Appearance) => appearanceVariables(appearance) as CSSProperties;

/** Five squares in the theme's own colours: page, card, accent, second colour and good news. */
function ThemeSwatch({ theme }: { theme: AppTheme }) {
  return (
    <span
      aria-hidden
      className="look-scope flex h-16 items-end gap-1.5 border-b border-border bg-background p-3 dot-grid"
      style={styleOf({ theme, accent: null, pixelFont: true })}
    >
      <span className="h-full flex-1 pixel-box bg-card" />
      <span className="h-3/4 w-5 bg-primary" />
      <span className="h-1/2 w-5 bg-signal" />
      <span className="h-1/3 w-5 bg-success" />
    </span>
  );
}

/** A made-up track: louder towards the drop. */
const BARS = Array.from({ length: 36 }, (_, index) => {
  const at = index / 36;
  const part = at < 0.3 ? 0.4 : at < 0.55 ? 0.75 : at < 0.65 ? 0.35 : 0.95;
  return Math.round(part * (40 + 60 * Math.abs(Math.cos(index * 0.7))));
});
const PLAYED_BARS = 14;
const HEAT = ["bg-heat-0", "bg-heat-1", "bg-heat-2", "bg-heat-3", "bg-heat-4"] as const;
const HEAT_ROW = [0, 1, 1, 2, 3, 4, 4, 3, 2, 3, 4, 2, 1, 0, 0, 1, 2, 2];

/**
 * A small piece of the app in the chosen look: a menu, a card with a track,
 * buttons and labels. Nothing in it can be pressed.
 */
function ThemePreview({ appearance }: { appearance: Appearance }) {
  const t = useTranslations("appearance.preview");
  const tNav = useTranslations("nav");
  return (
    <div
      role="group"
      aria-label={t("label")}
      inert
      className="look-scope flex overflow-hidden pixel-box border bg-background text-foreground dot-grid"
      style={styleOf(appearance)}
    >
      <div className="flex w-24 shrink-0 flex-col gap-1 border-e border-sidebar-border bg-sidebar py-3 font-pixel text-xs">
        <span className="relative bg-sidebar-accent px-3 py-1.5 text-sidebar-accent-foreground before:absolute before:inset-y-1.5 before:start-0 before:w-0.5 before:bg-primary">
          {tNav("dashboard")}
        </span>
        <span className="px-3 py-1.5 text-muted-foreground">{tNav("tracks")}</span>
        <span className="px-3 py-1.5 text-muted-foreground">{tNav("campaigns")}</span>
        <span className="px-3 py-1.5 text-muted-foreground">{tNav("contacts")}</span>
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-3 p-3">
        <div className="flex flex-col gap-1">
          <p className="font-pixel text-lg leading-tight">{t("track")}</p>
          <p className="neon-text font-pixel text-xs text-success">{t("tagline")}</p>
        </div>
        <div className="flex flex-col gap-2 pixel-box border bg-card p-3 text-card-foreground">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="text-muted-foreground">{t("stats")}</span>
            <Badge>{t("badge")}</Badge>
          </div>
          <div aria-hidden className="flex h-10 items-end gap-px">
            {BARS.map((height, index) => (
              <span
                key={index}
                className={cn(
                  "flex-1",
                  index < PLAYED_BARS ? "bg-waveform-played" : "bg-(--waveform-unplayed)",
                )}
                style={{ height: `${height}%` }}
              />
            ))}
          </div>
          <div aria-hidden className="flex h-2 gap-px">
            {HEAT_ROW.map((level, index) => (
              <span key={index} className={cn("flex-1", HEAT[level])} />
            ))}
          </div>
          <p className="text-xs">
            <span className="text-signal">{t("replied")}</span>
            <span className="text-muted-foreground"> · </span>
            <span className="text-primary">{t("link")}</span>
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <span className={buttonVariants({ size: "sm" })}>{t("send")}</span>
          <span className={buttonVariants({ size: "sm", variant: "secondary" })}>{t("edit")}</span>
        </div>
        <p className="text-xs text-destructive">{t("problem")}</p>
      </div>
    </div>
  );
}
