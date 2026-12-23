import { z } from "zod";
import { blend, contrast, luminance, nearestShade, type HexColor } from "./color";
import {
  isLightBackground,
  lookOf,
  MIN_TEXT_CONTRAST,
  type LookColors,
  type LookPalette,
  type LookVariable,
  type SavedLook,
} from "./listening-look";

/*
 * A heading font and a background picture for the artist's listening pages,
 * on top of their own colours (listening-look.ts). Part of a paid plan
 * (`pageStyle` in plans.ts). Fonts ship with the app (the `geist` package,
 * SIL Open Font License 1.1) and are served from this origin; no page asks a
 * font service for anything.
 */

/** "pixel" is LinkTrack's own heading font and the default. */
export const HEADING_FONTS = ["pixel", "clean", "serif", "mono", "dots"] as const;
export type HeadingFont = (typeof HEADING_FONTS)[number];

/**
 * The CSS variable each font's family is in. The root layout sets them all
 * (src/app/heading-fonts.ts); a browser downloads a font only when a page
 * uses it.
 */
const HEADING_FONT_VARIABLES: Record<HeadingFont, string> = {
  pixel: "--font-geist-pixel-square",
  clean: "--font-geist-sans",
  serif: "--font-heading-serif",
  mono: "--font-heading-mono",
  dots: "--font-heading-dots",
};

export function headingFontValue(font: HeadingFont): string {
  return `var(${HEADING_FONT_VARIABLES[font]})`;
}

/** "plain" is the page colour of the look; "artwork" the track's artwork, blurred. */
export const BACKDROP_KINDS = ["plain", "artwork", "picture"] as const;
export type BackdropKind = (typeof BACKDROP_KINDS)[number];

/** What a page needs to show the picture. The file's own name never leaves the server. */
export interface BackdropPicture {
  id: string;
  width: number;
  height: number;
}

export type SavedBackdrop =
  { kind: "plain" } | { kind: "artwork" } | { kind: "picture"; picture: BackdropPicture };

export interface SavedStyle {
  font: HeadingFont;
  backdrop: SavedBackdrop;
}

export const DEFAULT_STYLE: SavedStyle = { font: "pixel", backdrop: { kind: "plain" } };

/** The style recipients see: the saved one while the plan includes it, else the default. */
export function shownStyleOf(saved: SavedStyle, included: boolean): SavedStyle {
  return included ? saved : DEFAULT_STYLE;
}

/*
 * Like the logo, the artist's browser shrinks and re-encodes the picture, and
 * the server checks the result by its bytes (picture-container.ts). A photo
 * needs no transparency, so it is a WebP or a JPEG.
 */
export const backdropLimits = {
  /** Sharp enough on a large screen behind a tinted layer. */
  maxSide: 1920,
  /** Smaller than this looks blurred even on a phone. */
  minSide: 320,
  maxBytes: 1024 * 1024,
} as const;

/** The id changes with every upload, so browsers may keep the file for a year. */
export function artistBackdropPath(pictureId: string): string {
  return `/artist-background/${pictureId}`;
}

/**
 * The picture behind a page, when the look has one and there is a picture to
 * show: the artist's own, or else the first artwork on the page, blurred.
 * Every page and preview picks it here, so they all show the same one.
 */
export function backdropOf(
  look: SavedLook | null,
  artworkSrc: string | null,
): { src: string; blur: boolean } | null {
  const backdrop = look?.style.backdrop;
  if (backdrop?.kind === "picture") {
    return { src: artistBackdropPath(backdrop.picture.id), blur: false };
  }
  if (backdrop?.kind !== "artwork" || artworkSrc === null) return null;
  return { src: artworkSrc, blur: true };
}

export function isBackdropSize({ width, height }: { width: number; height: number }): boolean {
  return (
    Math.min(width, height) >= backdropLimits.minSide &&
    Math.max(width, height) <= backdropLimits.maxSide
  );
}

/** The size to store: within the limits, in the picture's own shape, never enlarged. */
export function fitBackdrop(size: { width: number; height: number }, scale = 1) {
  const factor = Math.min(1, backdropLimits.maxSide / Math.max(size.width, size.height)) * scale;
  return {
    width: Math.max(1, Math.round(size.width * factor)),
    height: Math.max(1, Math.round(size.height * factor)),
  };
}

/** Every colour of words that stand straight on the page, not in a box. */
export const PAGE_TEXT = [
  "foreground",
  "muted-foreground",
  "primary-ink",
  "destructive",
  "success",
] as const satisfies readonly LookVariable[];

/*
 * How much of the page colour lies over the picture. Enough that the picture
 * stays a mood, not a pattern under the words; text colours that would still
 * be hard to read on it get a stronger shade (below).
 */
const TINT = { dark: 0.72, light: 0.8 } as const;

/**
 * The look's colours for a page with a picture behind it. The picture can be
 * anything, so every word on the page is checked against the darkest and the
 * lightest picture there can be, as seen through the tinted layer; any other
 * picture lies between those two.
 */
export function backdropLookOf(colors: LookColors): { palette: LookPalette; tint: number } {
  const { palette } = lookOf(colors);
  const light = isLightBackground(colors.background);
  const tint = light ? TINT.light : TINT.dark;
  const darkest = blend("#000000", palette.background, tint);
  const lightest = blend("#ffffff", palette.background, tint);
  const [low, high] = [luminance(darkest), luminance(lightest)];
  const readable = (shade: HexColor) => {
    const level = luminance(shade);
    if (level >= low && level <= high) return false;
    return [darkest, lightest, palette.card, palette.muted].every(
      (ground) => contrast(shade, ground) >= MIN_TEXT_CONTRAST,
    );
  };
  const strongest: HexColor = light ? "#000000" : "#ffffff";
  const adjusted: Record<LookVariable, HexColor> = { ...palette };
  for (const name of PAGE_TEXT) {
    adjusted[name] = nearestShade(palette[name], readable) ?? strongest;
  }
  return { palette: adjusted, tint };
}

/**
 * The style's own CSS for the whole page, next to the look's colours. Like
 * `lookCss`, it goes into a `<style>` element, so only the font's fixed
 * variable and a checked number can reach it.
 */
export function styleCss({ font, tint }: { font: HeadingFont; tint: number | null }): string {
  const declarations: string[] = [];
  if (font !== "pixel") declarations.push(`--heading-font:${headingFontValue(font)}`);
  if (tint !== null) {
    if (!Number.isFinite(tint) || tint < 0 || tint > 1) throw new Error("not a tint");
    declarations.push(`--backdrop-tint:${tint}`);
  }
  return declarations.length === 0 ? "" : `html.dark{${declarations.join(";")}}`;
}

/** What the editor sends for the style. The picture's file is checked apart, by its bytes. */
export const styleInputSchema = z
  .object({
    headingFont: z.enum(HEADING_FONTS).default("pixel"),
    backdrop: z.enum(BACKDROP_KINDS).default("plain"),
    backdropChange: z.enum(["keep", "replace"]).default("keep"),
    backdropPicture: z
      .instanceof(Blob)
      .refine((file) => file.size > 0 && file.size <= backdropLimits.maxBytes)
      .optional(),
  })
  .refine(
    (input) =>
      input.backdrop !== "picture" ||
      input.backdropChange !== "replace" ||
      input.backdropPicture !== undefined,
  );
export type StyleInput = z.infer<typeof styleInputSchema>;
