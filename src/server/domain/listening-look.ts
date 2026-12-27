import { z } from "zod";
import {
  blend,
  contrast,
  isHexColor,
  lightness,
  nearestShade,
  withLightness,
  type HexColor,
} from "./color";
import { artistLogoPath, logoLimits, LOGO_TONES, type LogoTone } from "./listening-logo";
import type { SavedStyle } from "./listening-style";

/*
 * The artist's own look for the pages recipients see. The artist makes two
 * choices, a background and one colour. Everything else is worked out here,
 * so that every combination is readable (WCAG 2.1 AA).
 */

export const LOOK_BACKGROUNDS = ["black", "night", "plum", "white", "cream", "mist"] as const;
export type LookBackground = (typeof LOOK_BACKGROUNDS)[number];

export interface LookColors {
  accent: HexColor;
  background: LookBackground;
}

/** What a page needs to show the logo. The file's own name never leaves the server. */
export interface LookLogo {
  id: string;
  width: number;
  height: number;
  tone: LogoTone;
}

export interface SavedLook extends LookColors {
  logo: LookLogo | null;
  /** The heading font and the background (listening-style.ts), a paid extra of its own. */
  style: SavedStyle;
}

/** LinkTrack's own look, as close as one colour on one background comes to it. */
export const LINKTRACK_LOOK: LookColors = { accent: "#ff7420", background: "black" };

/** Ready-made looks, for artists who would rather not choose colours. */
export const READY_LOOKS = [
  { id: "acid", accent: "#c6ff3d", background: "black" },
  { id: "ice", accent: "#5ad1ff", background: "night" },
  { id: "sunset", accent: "#ff7a59", background: "plum" },
  { id: "rose", accent: "#be0a4c", background: "white" },
  { id: "ink", accent: "#1f1b16", background: "cream" },
  { id: "lagoon", accent: "#00776b", background: "mist" },
] as const satisfies readonly (LookColors & { id: string })[];

interface Ground {
  isLight: boolean;
  page: HexColor;
  card: HexColor;
  text: HexColor;
  success: HexColor;
  destructive: HexColor;
}

const DARK = {
  isLight: false,
  text: "#f7f5f2",
  success: "#5fe37a",
  destructive: "#ff8087",
} as const;
const LIGHT = {
  isLight: true,
  text: "#171412",
  success: "#0b6b29",
  destructive: "#a80f28",
} as const;

const GROUNDS: Record<LookBackground, Ground> = {
  black: { ...DARK, page: "#0b0908", card: "#151210" },
  night: { ...DARK, page: "#0a1020", card: "#111a30" },
  plum: { ...DARK, page: "#180b1c", card: "#24122a" },
  white: { ...LIGHT, page: "#ffffff", card: "#f7f7f7" },
  cream: { ...LIGHT, page: "#f6eedd", card: "#fdf8ec" },
  mist: { ...LIGHT, page: "#e6edf1", card: "#f5f8fa" },
};

/** The page's own colour; without a look, the one the app's root layout names. */
export const LINKTRACK_PAGE_COLOR = "#110f0d";
export const pageColorOf = (look: LookColors | null): string =>
  look ? GROUNDS[look.background].page : LINKTRACK_PAGE_COLOR;

export const isLightBackground = (background: LookBackground) => GROUNDS[background].isLight;

/** WCAG 2.1 AA for text of any size. */
export const MIN_TEXT_CONTRAST = 4.5;
/** Less than this and a button melts into the page. Its label is always readable. */
export const MIN_BUTTON_CONTRAST = 1.5;
/** How strongly the accent tints a chosen answer (`bg-primary/15`). */
export const CHOSEN_TINT = 0.15;
/** How far a button's colour moves when the pointer is on it. */
const HOVER_STEP = 0.05;

/** The custom properties a look sets, by name without the dashes (see globals.css). */
export const LOOK_VARIABLES = [
  "background",
  "foreground",
  "card",
  "card-foreground",
  "popover",
  "popover-foreground",
  "primary",
  "primary-foreground",
  "primary-hover",
  "primary-edge",
  "primary-ink",
  "secondary",
  "secondary-foreground",
  "muted",
  "muted-foreground",
  "accent",
  "accent-foreground",
  "destructive",
  "success",
  "signal",
  "border",
  "input",
  "ring",
  "pixel-edge",
  "grid-dot",
  "waveform-played",
  "waveform-unplayed",
  "waveform-hover",
] as const;
export type LookVariable = (typeof LOOK_VARIABLES)[number];
export type LookPalette = Readonly<Record<LookVariable, HexColor>>;

export type ShadeChange = "same" | "lighter" | "darker";

export interface Look {
  palette: LookPalette;
  /** What had to happen to the artist's colour on buttons, and for text and lines. */
  changes: { button: ShadeChange; text: ShadeChange };
}

/** Below this nobody sees a difference, so nothing is said about it. */
const VISIBLE_CHANGE = 0.02;

function changeOf(from: HexColor, to: HexColor): ShadeChange {
  const difference = lightness(to) - lightness(from);
  if (Math.abs(difference) < VISIBLE_CHANGE) return "same";
  return difference > 0 ? "lighter" : "darker";
}

/** White or black, whichever can be read on this colour. One of them always can. */
export function labelOn(fill: HexColor): HexColor {
  return contrast("#ffffff", fill) >= MIN_TEXT_CONTRAST ? "#ffffff" : "#000000";
}

/**
 * Every colour of a page in this look. A colour that cannot be read on its
 * background is replaced with the closest shade of it that can, never refused.
 */
export function lookOf({ accent, background }: LookColors): Look {
  const { page, card, text, success, destructive, isLight } = GROUNDS[background];
  const over = (base: HexColor, amount: number) => blend(base, text, amount);
  const strongest: HexColor = isLight ? "#000000" : "#ffffff";

  const primary =
    nearestShade(accent, (shade) =>
      [page, card].every((base) => contrast(shade, base) >= MIN_BUTTON_CONTRAST),
    ) ?? strongest;
  const label = labelOn(primary);
  const muted = over(card, 0.08);
  const ink =
    nearestShade(accent, (shade) =>
      [page, card, muted, blend(card, primary, CHOSEN_TINT)].every(
        (base) => contrast(shade, base) >= MIN_TEXT_CONTRAST,
      ),
    ) ?? strongest;
  // Away from the label's colour, so a hovered button is easier to read, not harder.
  const towardsReadable = label === "#ffffff" ? -HOVER_STEP : HOVER_STEP;
  const unplayed = over(card, isLight ? 0.36 : 0.28);

  return {
    palette: {
      background: page,
      foreground: text,
      card,
      "card-foreground": text,
      popover: card,
      "popover-foreground": text,
      primary,
      "primary-foreground": label,
      "primary-hover": withLightness(primary, lightness(primary) + towardsReadable),
      "primary-edge": withLightness(primary, lightness(primary) * 0.7),
      "primary-ink": ink,
      secondary: over(card, 0.1),
      "secondary-foreground": text,
      muted,
      "muted-foreground": over(card, isLight ? 0.72 : 0.66),
      accent: muted,
      "accent-foreground": text,
      destructive,
      success,
      signal: ink,
      border: over(card, 0.14),
      input: over(card, 0.2),
      ring: text,
      "pixel-edge": over(page, 0.22),
      "grid-dot": over(page, 0.06),
      "waveform-played": ink,
      "waveform-unplayed": unplayed,
      "waveform-hover": blend(unplayed, ink, 0.5),
    },
    changes: { button: changeOf(accent, primary), text: changeOf(accent, ink) },
  };
}

/** What the browser draws itself (tick boxes, menus, scroll bars) follows this. */
export function colorSchemeOf(palette: LookPalette): "light" | "dark" {
  return lightness(palette.background) > 0.5 ? "light" : "dark";
}

/**
 * The look as one CSS rule for the whole page. It wins over `.dark` in
 * globals.css. Every value is checked again here: this text goes into a
 * `<style>` element, so nothing but a colour may ever reach it.
 */
export function lookCss(palette: LookPalette): string {
  const declarations = LOOK_VARIABLES.map((name) => {
    const value: string = palette[name];
    if (!isHexColor(value)) throw new Error(`not a colour: --${name}`);
    return `--${name}:${value}`;
  });
  return `html.dark{color-scheme:${colorSchemeOf(palette)};${declarations.join(";")}}`;
}

/** The look for one part of a page, as React's `style` takes it. */
export function lookStyle(palette: LookPalette): Record<`--${LookVariable}`, HexColor> {
  return Object.fromEntries(LOOK_VARIABLES.map((name) => [`--${name}`, palette[name]])) as Record<
    `--${LookVariable}`,
    HexColor
  >;
}

/** A light logo on a light page, or a dark one on a dark page, gets a plate behind it. */
export function logoPlate(tone: LogoTone, background: LookBackground): "light" | "dark" | null {
  if (tone === "any") return null;
  const onLight = isLightBackground(background);
  if (tone === "light") return onLight ? "dark" : null;
  return onLight ? null : "light";
}

/** The logo and the page it stands on, as the pages draw it. */
export interface ShownLogo extends Omit<LookLogo, "id"> {
  src: string;
  background: LookBackground;
}

export function shownLogoOf(look: SavedLook | null): ShownLogo | null {
  if (!look?.logo) return null;
  const { id, ...logo } = look.logo;
  return { ...logo, src: artistLogoPath(id), background: look.background };
}

const colorSchema = z
  .string()
  .transform((value) => value.trim().toLowerCase())
  .refine(isHexColor, { error: "color_invalid" });

/** What the editor sends. The logo's file is checked apart, by its bytes. */
export const lookInputSchema = z
  .object({
    accent: colorSchema,
    background: z.enum(LOOK_BACKGROUNDS),
    logoChange: z.enum(["keep", "remove", "replace"]),
    logoTone: z.enum(LOGO_TONES).default("any"),
    logo: z
      .instanceof(Blob)
      .refine((file) => file.size > 0 && file.size <= logoLimits.maxBytes)
      .optional(),
  })
  .refine((input) => input.logoChange !== "replace" || input.logo !== undefined);
export type LookInput = z.infer<typeof lookInputSchema>;
