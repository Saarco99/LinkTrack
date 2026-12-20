/*
 * The artist's logo on their listening pages. Like the profile picture
 * (artist-picture.ts), the artist's browser re-encodes it and the server
 * checks the result by its bytes. Unlike the picture, it keeps its shape and
 * its transparency. No SVG: that is a document which can carry scripts.
 */

export const LOGO_FORMATS = ["webp", "png"] as const;
export type LogoFormat = (typeof LOGO_FORMATS)[number];

export const LOGO_CONTENT_TYPES: Record<LogoFormat, string> = {
  webp: "image/webp",
  png: "image/png",
};

export const logoLimits = {
  // About three times the size it is shown at, for sharp phone screens.
  maxWidth: 960,
  maxHeight: 288,
  /** Smaller than this is a speck or an empty file, not a logo. */
  minSide: 16,
  maxBytes: 500 * 1024,
} as const;

/** Which pages the logo disappears on: "light" ones need a dark plate on a light page. */
export const LOGO_TONES = ["any", "light", "dark"] as const;
export type LogoTone = (typeof LOGO_TONES)[number];

/** The id changes with every upload, so browsers may keep the file for a year. */
export function artistLogoPath(logoId: string): string {
  return `/artist-logo/${logoId}`;
}

/** Whether the server may keep a logo of this size. */
export function isLogoSize({ width, height }: { width: number; height: number }): boolean {
  return (
    width >= logoLimits.minSide &&
    height >= logoLimits.minSide &&
    width <= logoLimits.maxWidth &&
    height <= logoLimits.maxHeight
  );
}

/** The size to store: within the limits, in the logo's own shape, never enlarged. */
export function fitLogo(size: { width: number; height: number }, scale = 1) {
  const factor =
    Math.min(1, logoLimits.maxWidth / size.width, logoLimits.maxHeight / size.height) * scale;
  return {
    width: Math.max(1, Math.round(size.width * factor)),
    height: Math.max(1, Math.round(size.height * factor)),
  };
}

/** Pixels as a canvas gives them: red, green, blue and opacity, row by row. */
export interface Pixels {
  data: ArrayLike<number>;
  width: number;
  height: number;
}

/** A pixel less solid than this does not count as part of the logo. */
const VISIBLE_ALPHA = 32;

/** The part of the picture that is not empty, or null when all of it is. */
export function visibleArea({ data, width, height }: Pixels) {
  let [left, top, right, bottom] = [width, height, -1, -1];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if ((data[(y * width + x) * 4 + 3] ?? 0) < VISIBLE_ALPHA) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = y;
    }
  }
  return right < 0 ? null : { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
}

/** Luminance (0–1) above which a colour vanishes on white, and below which on black. */
const TOO_LIGHT = 0.5;
const TOO_DARK = 0.06;
/** A logo that loses this share of itself needs a plate. */
const LOST_SHARE = 0.3;
/** With this much of the picture filled, the logo brings its own background. */
const FILLED_SHARE = 0.97;

/**
 * Whether a see-through logo would vanish on a light or on a dark page. A logo
 * with its own background is readable anywhere.
 */
export function logoTone({ data, width, height }: Pixels): LogoTone {
  let [solid, light, dark] = [0, 0, 0];
  const linear = (channel: number | undefined) => ((channel ?? 0) / 255) ** 2.2;
  for (let at = 0; at < width * height * 4; at += 4) {
    if ((data[at + 3] ?? 0) < 128) continue;
    solid += 1;
    const luminance =
      0.2126 * linear(data[at]) + 0.7152 * linear(data[at + 1]) + 0.0722 * linear(data[at + 2]);
    if (luminance > TOO_LIGHT) light += 1;
    else if (luminance < TOO_DARK) dark += 1;
  }
  if (solid === 0 || solid >= width * height * FILLED_SHARE) return "any";
  if (Math.max(light, dark) < solid * LOST_SHARE) return "any";
  return light >= dark ? "light" : "dark";
}
