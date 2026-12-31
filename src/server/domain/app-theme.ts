import { z } from "zod";
import { MARK_GLOW, MARK_INK } from "@/lib/brand-mark";
import { blend, contrast, fitChroma, oklchToHex, parseOklch, type HexColor } from "./color";

/*
 * The look of the signed-in app and the public site, chosen per account in
 * Settings → Appearance. Recipient pages (listening, catalog, shared report)
 * never take it: they show the artist's own look (listening-look.ts), or
 * Studio when there is none. Every theme, with every accent, passes the
 * checks in `contrastChecks` (WCAG 2.1 AA; AAA for all text in High
 * contrast), and app-theme.test.ts runs them all.
 */

export const APP_THEMES = ["studio", "daylight", "midnight", "contrast"] as const;
export type AppTheme = (typeof APP_THEMES)[number];

/**
 * How a theme draws things besides colour. Pixel: the pixel font, square
 * corners, stepped edges and stepped motion. Smooth: a modern site, with the
 * plain font, rounded corners, thin edges with a soft shadow and eased motion.
 */
export const APP_LOOKS = ["pixel", "smooth"] as const;
export type AppLook = (typeof APP_LOOKS)[number];

export const APP_ACCENTS = ["orange", "pink", "purple", "blue", "teal", "gold"] as const;
export type AppAccent = (typeof APP_ACCENTS)[number];

export interface Appearance {
  theme: AppTheme;
  /** Null keeps the theme's own colour, so a new theme brings its own. */
  accent: AppAccent | null;
  /** The pixel font for titles, buttons and labels; off, they use the plain font. */
  pixelFont: boolean;
}

export const DEFAULT_APPEARANCE: Appearance = { theme: "studio", accent: null, pixelFont: true };

/**
 * Light or dark for a visitor without an account, kept by their browser alone.
 * Signing up saves it as the account's first theme (server/auth/auth.ts); from
 * then on only the account counts.
 */
export const SITE_THEME_COOKIE = "linktrack_site_theme";
const SITE_THEME_SECONDS = 365 * 24 * 60 * 60;

/** What the browser is told to remember. Anything but "light" reads as dark. */
export function siteThemeCookie(scheme: ColorScheme, secure: boolean): string {
  return `${SITE_THEME_COOKIE}=${scheme}; Path=/; Max-Age=${SITE_THEME_SECONDS}; SameSite=Lax${secure ? "; Secure" : ""}`;
}

export function visitorAppearance(cookie: string | null | undefined): Appearance {
  return cookie === "light" ? { ...DEFAULT_APPEARANCE, theme: "daylight" } : DEFAULT_APPEARANCE;
}

/** What Settings → Appearance sends. An unticked box sends nothing, so no field means off. */
export const appearanceInputSchema = z.object({
  theme: z.enum(APP_THEMES),
  accent: z
    .enum([...APP_ACCENTS, "theme"])
    .transform((value) => (value === "theme" ? null : value)),
  pixelFont: z
    .literal("on")
    .optional()
    .transform((value) => value === "on"),
});

/** A saved row, read leniently: a value this version does not know falls back to the default. */
export const storedAppearanceSchema = z.object({
  theme: z.enum(APP_THEMES).catch(DEFAULT_APPEARANCE.theme),
  accent: z.enum(APP_ACCENTS).nullable().catch(null),
  pixelFont: z.boolean().catch(true),
});

/** Every custom property a theme sets, by name without the dashes (see globals.css). */
export const THEME_VARIABLES = [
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
  "secondary-edge",
  "muted",
  "muted-foreground",
  "accent",
  "accent-foreground",
  "destructive",
  "success",
  "warning",
  "signal",
  "signal-foreground",
  "border",
  "input",
  "ring",
  "pixel-edge",
  "grid-dot",
  "waveform-played",
  "waveform-unplayed",
  "waveform-hover",
  "heat-0",
  "heat-1",
  "heat-2",
  "heat-3",
  "heat-4",
  "chart-1",
  "chart-2",
  "chart-3",
  "chart-4",
  "chart-5",
  "sidebar",
  "sidebar-foreground",
  "sidebar-primary",
  "sidebar-primary-foreground",
  "sidebar-accent",
  "sidebar-accent-foreground",
  "sidebar-border",
  "sidebar-ring",
] as const;
export type ThemeVariable = (typeof THEME_VARIABLES)[number];
/** Every value is written `oklch(L C H)` or `oklch(L C H / A%)`, as in globals.css. */
export type ThemePalette = Readonly<Record<ThemeVariable, string>>;

/**
 * Studio as globals.css has it (`.dark`, with `:root` for the few values
 * `.dark` leaves out). It is also the look of recipient pages without the
 * artist's own, so it never changes here; app-theme.test.ts checks the two
 * stay the same.
 */
export const STUDIO_BASE: ThemePalette = {
  background: "oklch(0.14 0.004 60)",
  foreground: "oklch(0.97 0.003 80)",
  card: "oklch(0.18 0.005 60)",
  "card-foreground": "oklch(0.97 0.003 80)",
  popover: "oklch(0.19 0.005 60)",
  "popover-foreground": "oklch(0.97 0.003 80)",
  primary: "oklch(0.72 0.19 45)",
  "primary-foreground": "oklch(0.17 0.02 45)",
  "primary-hover": "oklch(0.77 0.18 47)",
  "primary-edge": "oklch(0.5 0.15 40)",
  "primary-ink": "oklch(0.72 0.19 45)",
  secondary: "oklch(0.25 0.006 60)",
  "secondary-foreground": "oklch(0.97 0.003 80)",
  "secondary-edge": "oklch(0.1 0.004 60)",
  muted: "oklch(0.22 0.005 60)",
  "muted-foreground": "oklch(0.71 0.01 70)",
  accent: "oklch(0.24 0.007 60)",
  "accent-foreground": "oklch(0.97 0.003 80)",
  destructive: "oklch(0.704 0.191 22.216)",
  success: "oklch(0.82 0.22 145)",
  warning: "oklch(0.828 0.189 84.429)",
  signal: "oklch(0.66 0.29 302)",
  "signal-foreground": "oklch(0.99 0 0)",
  border: "oklch(1 0.01 70 / 9%)",
  input: "oklch(1 0.01 70 / 14%)",
  ring: "oklch(0.66 0.29 302)",
  "pixel-edge": "oklch(1 0.01 70 / 16%)",
  "grid-dot": "oklch(1 0 0 / 4.5%)",
  "waveform-played": "oklch(0.72 0.19 45)",
  "waveform-unplayed": "oklch(0.42 0.006 60)",
  "waveform-hover": "oklch(0.58 0.12 45)",
  "heat-0": "oklch(0.3 0.005 60)",
  "heat-1": "oklch(0.45 0.08 50)",
  "heat-2": "oklch(0.57 0.13 47)",
  "heat-3": "oklch(0.69 0.17 45)",
  "heat-4": "oklch(0.82 0.17 60)",
  "chart-1": "oklch(0.72 0.19 45)",
  "chart-2": "oklch(0.8 0.13 75)",
  "chart-3": "oklch(0.65 0.12 20)",
  "chart-4": "oklch(0.6 0.02 60)",
  "chart-5": "oklch(0.45 0.01 60)",
  sidebar: "oklch(0.115 0.004 60)",
  "sidebar-foreground": "oklch(0.97 0.003 80)",
  "sidebar-primary": "oklch(0.72 0.19 45)",
  "sidebar-primary-foreground": "oklch(0.17 0.02 45)",
  "sidebar-accent": "oklch(0.2 0.006 60)",
  "sidebar-accent-foreground": "oklch(0.97 0.003 80)",
  "sidebar-border": "oklch(1 0.01 70 / 7%)",
  "sidebar-ring": "oklch(0.66 0.29 302)",
};

/**
 * Where Studio in the app reads better than the recipients' fallback: a dark
 * label on a lighter purple (readable on its own tint too), edges that stand
 * out from the page (WCAG 1.4.11), and a brighter focus ring.
 */
const STUDIO_APP: Partial<ThemePalette> = {
  signal: "oklch(0.7 0.25 302)",
  "signal-foreground": "oklch(0.15 0.03 302)",
  "pixel-edge": "oklch(1 0.01 70 / 36%)",
  input: "oklch(1 0.01 70 / 18%)",
  ring: "oklch(0.82 0.108 302)",
  "sidebar-ring": "oklch(0.82 0.108 302)",
};

const DAYLIGHT: ThemePalette = {
  background: "oklch(0.97 0.012 85)",
  foreground: "oklch(0.2 0.02 55)",
  card: "oklch(0.995 0.004 85)",
  "card-foreground": "oklch(0.2 0.02 55)",
  popover: "oklch(0.995 0.004 85)",
  "popover-foreground": "oklch(0.2 0.02 55)",
  primary: "oklch(0.51 0.165 42)",
  "primary-foreground": "oklch(0.99 0.004 85)",
  "primary-hover": "oklch(0.46 0.15 42)",
  "primary-edge": "oklch(0.37 0.12 40)",
  "primary-ink": "oklch(0.51 0.165 42)",
  secondary: "oklch(0.92 0.014 80)",
  "secondary-foreground": "oklch(0.2 0.02 55)",
  "secondary-edge": "oklch(0.76 0.02 75)",
  muted: "oklch(0.935 0.012 80)",
  "muted-foreground": "oklch(0.44 0.02 60)",
  accent: "oklch(0.925 0.014 80)",
  "accent-foreground": "oklch(0.2 0.02 55)",
  destructive: "oklch(0.47 0.18 27)",
  success: "oklch(0.48 0.13 150)",
  warning: "oklch(0.5 0.11 70)",
  signal: "oklch(0.5 0.22 302)",
  "signal-foreground": "oklch(0.99 0 0)",
  border: "oklch(0.2 0.02 55 / 14%)",
  input: "oklch(0.2 0.02 55 / 22%)",
  ring: "oklch(0.32 0.17 302)",
  "pixel-edge": "oklch(0.2 0.02 55 / 55%)",
  "grid-dot": "oklch(0.2 0.02 55 / 7%)",
  "waveform-played": "oklch(0.51 0.165 42)",
  "waveform-unplayed": "oklch(0.82 0.01 70)",
  "waveform-hover": "oklch(0.7 0.1 45)",
  "heat-0": "oklch(0.92 0.006 80)",
  "heat-1": "oklch(0.85 0.07 60)",
  "heat-2": "oklch(0.75 0.12 50)",
  "heat-3": "oklch(0.63 0.17 42)",
  "heat-4": "oklch(0.5 0.17 35)",
  "chart-1": "oklch(0.51 0.165 42)",
  "chart-2": "oklch(0.62 0.12 75)",
  "chart-3": "oklch(0.55 0.15 20)",
  "chart-4": "oklch(0.55 0.02 60)",
  "chart-5": "oklch(0.72 0.01 60)",
  sidebar: "oklch(0.945 0.014 82)",
  "sidebar-foreground": "oklch(0.2 0.02 55)",
  "sidebar-primary": "oklch(0.51 0.165 42)",
  "sidebar-primary-foreground": "oklch(0.99 0.004 85)",
  "sidebar-accent": "oklch(0.905 0.016 80)",
  "sidebar-accent-foreground": "oklch(0.2 0.02 55)",
  "sidebar-border": "oklch(0.2 0.02 55 / 10%)",
  "sidebar-ring": "oklch(0.32 0.17 302)",
};

const MIDNIGHT: ThemePalette = {
  background: "oklch(0.16 0.03 260)",
  foreground: "oklch(0.96 0.01 240)",
  card: "oklch(0.2 0.035 260)",
  "card-foreground": "oklch(0.96 0.01 240)",
  popover: "oklch(0.21 0.035 260)",
  "popover-foreground": "oklch(0.96 0.01 240)",
  primary: "oklch(0.8 0.13 205)",
  "primary-foreground": "oklch(0.18 0.03 240)",
  "primary-hover": "oklch(0.85 0.12 205)",
  "primary-edge": "oklch(0.55 0.1 210)",
  "primary-ink": "oklch(0.8 0.13 205)",
  secondary: "oklch(0.27 0.04 260)",
  "secondary-foreground": "oklch(0.96 0.01 240)",
  "secondary-edge": "oklch(0.11 0.03 260)",
  muted: "oklch(0.24 0.035 260)",
  "muted-foreground": "oklch(0.75 0.03 245)",
  accent: "oklch(0.26 0.04 260)",
  "accent-foreground": "oklch(0.96 0.01 240)",
  destructive: "oklch(0.72 0.17 18)",
  success: "oklch(0.82 0.17 160)",
  warning: "oklch(0.84 0.14 85)",
  signal: "oklch(0.72 0.2 345)",
  "signal-foreground": "oklch(0.16 0.03 345)",
  border: "oklch(0.9 0.03 240 / 10%)",
  input: "oklch(0.9 0.03 240 / 18%)",
  ring: "oklch(0.82 0.13 345)",
  "pixel-edge": "oklch(0.9 0.04 240 / 42%)",
  "grid-dot": "oklch(0.9 0.04 240 / 0%)",
  "waveform-played": "oklch(0.8 0.13 205)",
  "waveform-unplayed": "oklch(0.48 0.03 250)",
  "waveform-hover": "oklch(0.64 0.09 205)",
  "heat-0": "oklch(0.3 0.03 255)",
  "heat-1": "oklch(0.44 0.06 230)",
  "heat-2": "oklch(0.56 0.09 220)",
  "heat-3": "oklch(0.69 0.12 210)",
  "heat-4": "oklch(0.84 0.13 200)",
  "chart-1": "oklch(0.8 0.13 205)",
  "chart-2": "oklch(0.78 0.12 280)",
  "chart-3": "oklch(0.72 0.2 345)",
  "chart-4": "oklch(0.6 0.03 250)",
  "chart-5": "oklch(0.45 0.03 255)",
  sidebar: "oklch(0.13 0.028 260)",
  "sidebar-foreground": "oklch(0.96 0.01 240)",
  "sidebar-primary": "oklch(0.8 0.13 205)",
  "sidebar-primary-foreground": "oklch(0.18 0.03 240)",
  "sidebar-accent": "oklch(0.22 0.04 260)",
  "sidebar-accent-foreground": "oklch(0.96 0.01 240)",
  "sidebar-border": "oklch(0.9 0.03 240 / 8%)",
  "sidebar-ring": "oklch(0.82 0.13 345)",
};

const CONTRAST: ThemePalette = {
  background: "oklch(0 0 0)",
  foreground: "oklch(1 0 0)",
  card: "oklch(0.1 0 0)",
  "card-foreground": "oklch(1 0 0)",
  popover: "oklch(0.12 0 0)",
  "popover-foreground": "oklch(1 0 0)",
  primary: "oklch(0.92 0.19 102)",
  "primary-foreground": "oklch(0 0 0)",
  "primary-hover": "oklch(0.96 0.15 102)",
  "primary-edge": "oklch(0.65 0.13 100)",
  "primary-ink": "oklch(0.92 0.19 102)",
  secondary: "oklch(0.24 0 0)",
  "secondary-foreground": "oklch(1 0 0)",
  "secondary-edge": "oklch(0.6 0 0)",
  muted: "oklch(0.2 0 0)",
  "muted-foreground": "oklch(0.87 0 0)",
  accent: "oklch(0.24 0 0)",
  "accent-foreground": "oklch(1 0 0)",
  destructive: "oklch(0.8 0.14 25)",
  success: "oklch(0.88 0.2 150)",
  warning: "oklch(0.84 0.14 65)",
  signal: "oklch(0.86 0.13 210)",
  "signal-foreground": "oklch(0 0 0)",
  border: "oklch(1 0 0 / 45%)",
  input: "oklch(1 0 0 / 60%)",
  ring: "oklch(1 0 0)",
  "pixel-edge": "oklch(1 0 0 / 80%)",
  "grid-dot": "oklch(1 0 0 / 0%)",
  "waveform-played": "oklch(0.92 0.19 102)",
  // Dark enough that every accent's played part stands out from it, still 3:1 on a card.
  "waveform-unplayed": "oklch(0.47 0 0)",
  "waveform-hover": "oklch(0.72 0.1 100)",
  "heat-0": "oklch(0.25 0 0)",
  "heat-1": "oklch(0.45 0.08 95)",
  "heat-2": "oklch(0.6 0.12 98)",
  "heat-3": "oklch(0.76 0.15 100)",
  "heat-4": "oklch(0.93 0.19 102)",
  "chart-1": "oklch(0.92 0.19 102)",
  "chart-2": "oklch(0.86 0.13 210)",
  "chart-3": "oklch(0.8 0.13 340)",
  "chart-4": "oklch(0.75 0 0)",
  "chart-5": "oklch(0.55 0 0)",
  sidebar: "oklch(0 0 0)",
  "sidebar-foreground": "oklch(1 0 0)",
  "sidebar-primary": "oklch(0.92 0.19 102)",
  "sidebar-primary-foreground": "oklch(0 0 0)",
  "sidebar-accent": "oklch(0.22 0 0)",
  "sidebar-accent-foreground": "oklch(1 0 0)",
  "sidebar-border": "oklch(1 0 0 / 40%)",
  "sidebar-ring": "oklch(1 0 0)",
};

interface ThemeSpec {
  palette: ThemePalette;
  look: AppLook;
  /** The accent the theme comes with: choosing it is the same as keeping the theme's own. */
  ownAccent: AppAccent;
  /**
   * How light another accent is in this theme: light enough, or dark enough,
   * to read as text. Per accent where one value would wash some of them out.
   */
  accentLightness: number | Readonly<Record<AppAccent, number>>;
  /** The label on a button in another accent. */
  accentLabel: string;
  /** Hover moves away from the label's colour, so a hovered button reads better, not worse. */
  hoverStep: number;
  /** The second colour, and the accents too close to it to tell apart. */
  signalClashes: readonly AppAccent[];
}

const THEMES: Record<AppTheme, ThemeSpec> = {
  studio: {
    palette: { ...STUDIO_BASE, ...STUDIO_APP },
    look: "pixel",
    ownAccent: "orange",
    accentLightness: 0.74,
    accentLabel: "oklch(0.17 0.02 45)",
    hoverStep: 0.05,
    signalClashes: ["purple"],
  },
  daylight: {
    palette: DAYLIGHT,
    look: "pixel",
    ownAccent: "orange",
    accentLightness: 0.49,
    accentLabel: "oklch(0.99 0.004 85)",
    hoverStep: -0.05,
    signalClashes: ["purple"],
  },
  midnight: {
    palette: MIDNIGHT,
    look: "smooth",
    ownAccent: "teal",
    accentLightness: 0.78,
    accentLabel: "oklch(0.18 0.03 240)",
    hoverStep: 0.05,
    signalClashes: ["pink"],
  },
  contrast: {
    palette: CONTRAST,
    look: "pixel",
    ownAccent: "gold",
    // As dark as 7:1 text allows, so each accent still reads as its own colour.
    accentLightness: { orange: 0.77, pink: 0.78, purple: 0.77, blue: 0.76, teal: 0.8, gold: 0.88 },
    accentLabel: "oklch(0 0 0)",
    hoverStep: 0.04,
    signalClashes: ["teal", "blue"],
  },
};

/** Each accent's hue, and the strongest chroma it gets (less where sRGB cannot show it). */
const ACCENT_TONES: Record<AppAccent, { hue: number; chroma: number }> = {
  orange: { hue: 45, chroma: 0.19 },
  pink: { hue: 355, chroma: 0.2 },
  purple: { hue: 302, chroma: 0.22 },
  blue: { hue: 255, chroma: 0.17 },
  teal: { hue: 195, chroma: 0.13 },
  gold: { hue: 90, chroma: 0.17 },
};

const round = (value: number) => Math.round(value * 1000) / 1000;

/** A colour sRGB can show, so every screen shows the shade the checks measured. */
function tone(lightness: number, accent: AppAccent): string {
  const { hue, chroma } = ACCENT_TONES[accent];
  const shown = round(lightness);
  // Down, not to the nearest: rounding up could step outside sRGB again.
  const fitted = Math.floor(fitChroma(shown, chroma, hue) * 1000) / 1000;
  return `oklch(${shown} ${fitted} ${hue})`;
}

function lightnessOf(value: string): number {
  return parseOklch(value)?.lightness ?? 0;
}

/** The theme's own accent, or another one in this theme's shades. */
function accentColors(theme: AppTheme, accent: AppAccent | null): Partial<ThemePalette> {
  const spec = THEMES[theme];
  if (accent === null || accent === spec.ownAccent) return {};
  const lightness =
    typeof spec.accentLightness === "number" ? spec.accentLightness : spec.accentLightness[accent];
  const primary = tone(lightness, accent);
  const label = spec.accentLabel;
  const colors: Partial<Record<ThemeVariable, string>> = {
    primary,
    "primary-foreground": label,
    "primary-hover": tone(lightness + spec.hoverStep, accent),
    "primary-edge": tone(lightness * 0.68, accent),
    "primary-ink": primary,
    "sidebar-primary": primary,
    "sidebar-primary-foreground": label,
    "waveform-played": primary,
    "waveform-hover": tone(
      (lightness + lightnessOf(spec.palette["waveform-unplayed"])) / 2,
      accent,
    ),
    "chart-1": primary,
  };
  if (spec.signalClashes.includes(accent)) {
    // The two colours swap places: the theme's own accent becomes the second one.
    // The focus ring keeps its colour: it only has to stand out from the page.
    colors.signal = tone(lightnessOf(spec.palette.signal), spec.ownAccent);
  }
  return colors;
}

/** Every colour of the app in this appearance. */
export function paletteOf({ theme, accent }: Pick<Appearance, "theme" | "accent">): ThemePalette {
  return { ...THEMES[theme].palette, ...accentColors(theme, accent) };
}

/** The accent a swatch shows: the button colour it gives in this theme. */
export function accentSwatch(theme: AppTheme, accent: AppAccent | null): string {
  return paletteOf({ theme, accent }).primary;
}

export function ownAccentOf(theme: AppTheme): AppAccent {
  return THEMES[theme].ownAccent;
}

export function lookOf(theme: AppTheme): AppLook {
  return THEMES[theme].look;
}

export type ColorScheme = "light" | "dark";

/** What the browser draws itself (calendars, tick boxes, menus) follows this. */
export function colorSchemeOf(theme: AppTheme): ColorScheme {
  return lightnessOf(THEMES[theme].palette.background) > 0.5 ? "light" : "dark";
}

type LogoVariable = "--logo-center" | "--logo-middle" | "--logo-edge" | "--logo-ink";

/** `initial` lets the brand's own colours in, which the logo has as its fallback. */
const BRAND_LOGO: Readonly<Record<LogoVariable, string>> = {
  "--logo-center": "initial",
  "--logo-middle": "initial",
  "--logo-edge": "initial",
  "--logo-ink": "initial",
};

/**
 * The logo's tile (components/brand/logo.tsx) in the main colour, glowing like
 * the brand's: lighter in the middle, deeper at the edges. Studio's orange is
 * the brand itself, so there it keeps its exact colours.
 */
function logoVariables({
  theme,
  accent,
}: Pick<Appearance, "theme" | "accent">): Readonly<Record<LogoVariable, string>> {
  if (theme === "studio" && (accent ?? THEMES[theme].ownAccent) === "orange") return BRAND_LOGO;
  const palette = paletteOf({ theme, accent });
  const primary = parseOklch(palette.primary);
  if (!primary) return BRAND_LOGO;
  const shade = (step: number) => {
    const lightness = round(primary.lightness + step);
    const chroma = Math.floor(fitChroma(lightness, primary.chroma, primary.hue) * 1000) / 1000;
    return `oklch(${lightness} ${chroma} ${primary.hue})`;
  };
  // The line has to stand out from the whole tile, so the tile moves less
  // towards the line's own side.
  const darkLine = lightnessOf(palette["primary-foreground"]) < primary.lightness;
  return {
    "--logo-center": shade(darkLine ? 0.08 : 0.05),
    "--logo-middle": palette.primary,
    "--logo-edge": shade(darkLine ? -0.08 : -0.1),
    "--logo-ink": palette["primary-foreground"],
  };
}

type LookVariable =
  | "--radius"
  | "--box-edges"
  | "--box-lit"
  | "--box-match"
  | "--box-hover"
  | "--box-press"
  | "--button-drop"
  | "--pixel-icon"
  | "--line-icon"
  | "--motion-ease"
  | "--motion-loop";

/**
 * What globals.css reads for corners, box edges and motion (pixel-box,
 * pixel-box-lit, pop-hover, the animate-* utilities) and the buttons' raised
 * edge (components/ui/button.tsx), and which icons show (components/pixel/icons.tsx). `initial` lets the
 * pixel value written there through. The smooth edge is a 1px line in the
 * pixel-edge colour, which the contrast checks hold at 3:1 like the pixel edge.
 */
const LOOK_VARIABLES: Record<AppLook, Readonly<Record<LookVariable, string>>> = {
  pixel: {
    "--radius": "0rem",
    "--box-edges": "initial",
    "--box-lit": "initial",
    "--box-match": "initial",
    "--box-hover": "initial",
    "--box-press": "initial",
    "--button-drop": "initial",
    "--pixel-icon": "initial",
    "--line-icon": "initial",
    "--motion-ease": "initial",
    "--motion-loop": "initial",
  },
  smooth: {
    "--radius": "0.75rem",
    "--box-edges":
      "0 0 0 1px var(--pixel-edge),0 1px 2px oklch(0 0 0 / 24%),0 12px 32px -16px oklch(0 0 0 / 60%)",
    "--box-lit": "0 0 0 2px var(--primary),0 14px 36px -14px var(--signal)",
    "--box-match": "0 0 0 2px var(--success)",
    "--box-hover": "0 16px 36px -14px var(--signal)",
    "--box-press": "0 4px 12px -6px var(--signal)",
    "--button-drop": "1px",
    "--pixel-icon": "none",
    "--line-icon": "block",
    "--motion-ease": "cubic-bezier(0.2,0,0,1)",
    "--motion-loop": "linear",
  },
};

export function lookVariables(look: AppLook): Readonly<Record<LookVariable, string>> {
  return LOOK_VARIABLES[look];
}

/**
 * Pages that show an artist's own look carry this attribute; the theme stays
 * off them even when the app's stylesheet is already loaded (a client-side
 * navigation keeps it).
 */
export const OWN_LOOK_ATTRIBUTE = "data-own-look";

/** Where the person's theme is served (src/app/theme.css/route.ts). */
export const APP_THEME_STYLESHEET = "/theme.css";

/** Display text in the plain font, or back to the pixel font (`initial` lets the fallback in). */
const DISPLAY_FONTS = { pixel: "initial", plain: "var(--font-geist-sans)" } as const;

/** The neon glow behind short display text (neon-text), which only works on dark. */
const TEXT_GLOWS: Readonly<Record<ColorScheme, string>> = { light: "none", dark: "initial" };

export type AppearanceVariables = Readonly<
  Record<
    `--${ThemeVariable}` | "--display-font" | "--text-glow" | LookVariable | LogoVariable,
    string
  >
>;

/**
 * Every value the appearance sets, as React's `style` takes them (the live
 * preview). All of them, not only those that differ from Studio: a stylesheet
 * loaded after a change must win over the one loaded before it.
 */
export function appearanceVariables(appearance: Appearance): AppearanceVariables {
  const palette = paletteOf(appearance);
  const variables = Object.fromEntries(
    THEME_VARIABLES.map((name) => [`--${name}`, palette[name]] as const),
  ) as Record<`--${ThemeVariable}`, string>;
  const look = lookOf(appearance.theme);
  // A smooth theme has no pixel font: the choice is kept for the pixel themes.
  const pixelFont = look === "pixel" && appearance.pixelFont;
  return {
    ...variables,
    "--display-font": pixelFont ? DISPLAY_FONTS.pixel : DISPLAY_FONTS.plain,
    "--text-glow": TEXT_GLOWS[colorSchemeOf(appearance.theme)],
    ...LOOK_VARIABLES[look],
    ...logoVariables(appearance),
  };
}

/**
 * The stylesheet `/theme.css` serves. Values come only from the tables above
 * and are checked once more, since this text is CSS: nothing a person typed
 * reaches it. `--app-theme` names the theme, for tests and for people who
 * look at the page's styles. A visitor also gets the button that changes it
 * (components/public/site-theme-switch.tsx), offering the scheme not shown.
 */
export function appearanceCss(appearance: Appearance, forVisitor = false): string {
  const look = LOOK_VARIABLES[lookOf(appearance.theme)] as Readonly<Record<string, string>>;
  const brandLogo = BRAND_LOGO as Readonly<Record<string, string>>;
  const declarations = Object.entries(appearanceVariables(appearance)).map(([name, value]) => {
    const known =
      parseOklch(value) !== null ||
      (Object.values(DISPLAY_FONTS) as string[]).includes(value) ||
      Object.values(TEXT_GLOWS).includes(value) ||
      look[name] === value ||
      brandLogo[name] === value;
    if (!known) throw new Error(`not a theme value: ${name}`);
    return `${name}:${value}`;
  });
  const scheme = colorSchemeOf(appearance.theme);
  declarations.push(`color-scheme:${scheme}`);
  declarations.push(`--offer-light:${scheme === "dark" ? "flex" : "none"}`);
  declarations.push(`--offer-dark:${scheme === "light" ? "flex" : "none"}`);
  declarations.push(`--theme-switch:${forVisitor ? "flex" : "none"}`);
  declarations.push(`--app-theme:${appearance.theme}`);
  return `:root:not(:has([${OWN_LOOK_ATTRIBUTE}])){${declarations.join(";")}}\n`;
}

// ---------------------------------------------------------------------------
// Contrast checks

export type CheckKind = "text" | "ui";

export interface ContrastCheck {
  /** What is checked, such as "muted-foreground on card". */
  name: string;
  kind: CheckKind;
  ratio: number;
  minimum: number;
}

/** A colour, or one laid over another with some opacity (`bg-signal/15` on a card). */
type Surface = ThemeVariable | { tint: ThemeVariable; alpha: number; over: ThemeVariable };

interface Pair {
  text: ThemeVariable | "neutral-950";
  on: Surface;
  kind: CheckKind;
  /** The text or part drawn see-through, as `ring-ring/50` draws the focus ring. */
  alpha?: number;
}

const PAIRS: readonly Pair[] = [
  ...(
    [
      "background",
      "card",
      "popover",
      "muted",
      "secondary",
      "accent",
      "sidebar",
      "sidebar-accent",
    ] as const
  ).map((on): Pair => ({ text: "foreground", on, kind: "text" })),
  ...(["background", "card", "popover", "muted", "sidebar"] as const).map((on): Pair => ({
    text: "muted-foreground",
    on,
    kind: "text",
  })),
  { text: "muted-foreground", on: "secondary", kind: "text" },
  { text: "card-foreground", on: "card", kind: "text" },
  { text: "popover-foreground", on: "popover", kind: "text" },
  { text: "secondary-foreground", on: "secondary", kind: "text" },
  { text: "accent-foreground", on: "accent", kind: "text" },
  { text: "sidebar-foreground", on: "sidebar", kind: "text" },
  { text: "sidebar-accent-foreground", on: "sidebar-accent", kind: "text" },
  ...(["background", "card", "muted", "sidebar", "sidebar-accent"] as const).map((on): Pair => ({
    text: "primary",
    on,
    kind: "text",
  })),
  { text: "primary", on: { tint: "primary", alpha: 0.1, over: "background" }, kind: "text" },
  { text: "primary-ink", on: "card", kind: "text" },
  { text: "primary-ink", on: { tint: "primary", alpha: 0.15, over: "card" }, kind: "text" },
  { text: "primary-foreground", on: "primary", kind: "text" },
  { text: "primary-foreground", on: "primary-hover", kind: "text" },
  { text: "sidebar-primary-foreground", on: "sidebar-primary", kind: "text" },
  ...(["background", "card"] as const).map((on): Pair => ({ text: "signal", on, kind: "text" })),
  { text: "signal", on: { tint: "signal", alpha: 0.15, over: "card" }, kind: "text" },
  { text: "signal-foreground", on: "signal", kind: "text" },
  ...(["background", "card"] as const).map((on): Pair => ({ text: "success", on, kind: "text" })),
  { text: "success", on: { tint: "success", alpha: 0.15, over: "card" }, kind: "text" },
  { text: "background", on: "success", kind: "text" },
  ...(["background", "card"] as const).map((on): Pair => ({
    text: "destructive",
    on,
    kind: "text",
  })),
  {
    text: "destructive",
    on: { tint: "destructive", alpha: 0.2, over: "background" },
    kind: "text",
  },
  ...(["background", "card"] as const).map((on): Pair => ({ text: "warning", on, kind: "text" })),
  // Parts that are not words (WCAG 1.4.11): 3:1 against what is around them.
  { text: "ring", on: "background", kind: "ui" },
  { text: "ring", on: "card", kind: "ui" },
  // Most focus rings are drawn at half strength (`ring-ring/50`).
  { text: "ring", alpha: 0.5, on: "background", kind: "ui" },
  { text: "ring", alpha: 0.5, on: "card", kind: "ui" },
  { text: "pixel-edge", on: "background", kind: "ui" },
  { text: "pixel-edge", on: "card", kind: "ui" },
  { text: "waveform-played", on: "card", kind: "ui" },
  { text: "waveform-played", on: "waveform-unplayed", kind: "ui" },
  { text: "heat-4", on: "card", kind: "ui" },
  { text: "heat-4", on: "heat-0", kind: "ui" },
  { text: "success", on: "secondary", kind: "ui" },
  { text: "neutral-950", on: "success", kind: "ui" },
];

const NEUTRAL_950 = "oklch(0.145 0 0)";

function hexOf(value: string, palette: ThemePalette, over?: HexColor): HexColor {
  const color = parseOklch(value);
  if (!color) throw new Error(`not an oklch colour: ${value}`);
  const solid = oklchToHex(color);
  if (color.alpha >= 1) return solid;
  return blend(over ?? surfaceHex("background", palette), solid, color.alpha);
}

function surfaceHex(surface: Surface, palette: ThemePalette): HexColor {
  if (typeof surface === "string") {
    // A see-through surface (a border, the sidebar's edge) sits on the page.
    return hexOf(palette[surface], palette, surface === "background" ? "#000000" : undefined);
  }
  const base = surfaceHex(surface.over, palette);
  return blend(base, hexOf(palette[surface.tint], palette, base), surface.alpha);
}

function surfaceName(surface: Surface): string {
  if (typeof surface === "string") return surface;
  return `${surface.tint}/${Math.round(surface.alpha * 100)} on ${surface.over}`;
}

/** WCAG 2.1 AA: 4.5:1 for text, 3:1 for other parts. High contrast meets AAA for text, 7:1. */
export const MINIMUMS = { text: 4.5, ui: 3, aaaText: 7 } as const;

/** Every pair of colours that must stay apart, measured as the browser shows them. */
export function contrastChecks(theme: AppTheme, accent: AppAccent | null): ContrastCheck[] {
  const palette = paletteOf({ theme, accent });
  const pairs = PAIRS.map(({ text, on, kind, alpha = 1 }): ContrastCheck => {
    const base = surfaceHex(on, palette);
    const shown = text === "neutral-950" ? NEUTRAL_950 : palette[text];
    const ratio = contrast(blend(base, hexOf(shown, palette, base), alpha), base);
    const minimum =
      kind === "ui" ? MINIMUMS.ui : theme === "contrast" ? MINIMUMS.aaaText : MINIMUMS.text;
    const drawn = alpha < 1 ? `${text}/${Math.round(alpha * 100)}` : text;
    return { name: `${drawn} on ${surfaceName(on)}`, kind, ratio, minimum };
  });
  // The logo's line on each part of its tile, as the brand has it or as the theme does.
  const logo = logoVariables({ theme, accent });
  const shown = (name: LogoVariable, brand: HexColor) =>
    logo[name] === "initial" ? brand : hexOf(logo[name], palette);
  const line = shown("--logo-ink", MARK_INK);
  return [
    ...pairs,
    ...MARK_GLOW.map(({ part, color }): ContrastCheck => ({
      name: `logo line on logo ${part}`,
      kind: "ui",
      ratio: contrast(line, shown(`--logo-${part}`, color)),
      minimum: MINIMUMS.ui,
    })),
  ];
}
