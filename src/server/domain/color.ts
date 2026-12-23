/*
 * Colour maths for the artist's own listening pages (domain/listening-look.ts)
 * and the app's themes (domain/app-theme.ts). Every colour is checked as a
 * "#rrggbb" string, so a contrast that is checked here is the contrast the
 * browser shows, rounding included.
 */

export type HexColor = `#${string}`;

const HEX_COLOR = /^#[0-9a-f]{6}$/;

export function isHexColor(value: string): value is HexColor {
  return HEX_COLOR.test(value);
}

type Triple = readonly [number, number, number];

function channels(color: HexColor): Triple {
  const value = Number.parseInt(color.slice(1), 16);
  return [(value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff];
}

function fromChannels(rgb: Triple): HexColor {
  const hex = rgb.map((channel) =>
    Math.min(255, Math.max(0, Math.round(channel)))
      .toString(16)
      .padStart(2, "0"),
  );
  return `#${hex.join("")}`;
}

const toLinear = (channel: number) => {
  const value = channel / 255;
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
};
const fromLinear = (value: number) =>
  255 * (value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055);

/** WCAG 2.1 relative luminance: 0 for black, 1 for white. */
export function luminance(color: HexColor): number {
  const [red, green, blue] = channels(color).map(toLinear) as unknown as Triple;
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

/** WCAG 2.1 contrast ratio, from 1 (the same) to 21 (black on white). */
export function contrast(one: HexColor, other: HexColor): number {
  const [a, b] = [luminance(one), luminance(other)];
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/** `top` laid over `base` with this opacity, as the browser paints it. */
export function blend(base: HexColor, top: HexColor, opacity: number): HexColor {
  const below = channels(base);
  const above = channels(top);
  const at = (index: 0 | 1 | 2) => below[index] + (above[index] - below[index]) * opacity;
  return fromChannels([at(0), at(1), at(2)]);
}

interface Oklab {
  lightness: number;
  a: number;
  b: number;
}

/** OKLab (Björn Ottosson, 2020): equal steps of lightness look equal. */
function toOklab(color: HexColor): Oklab {
  const [red, green, blue] = channels(color).map(toLinear) as unknown as Triple;
  const l = Math.cbrt(0.4122214708 * red + 0.5363325363 * green + 0.0514459929 * blue);
  const m = Math.cbrt(0.2119034982 * red + 0.6806995451 * green + 0.1073969566 * blue);
  const s = Math.cbrt(0.0883024619 * red + 0.2817188376 * green + 0.6299787005 * blue);
  return {
    lightness: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    a: 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    b: 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  };
}

function toLinearRgb({ lightness, a, b }: Oklab): Triple {
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

const GAMUT_SLACK = 0.0005;
const isShowable = (rgb: Triple) =>
  rgb.every((value) => value >= -GAMUT_SLACK && value <= 1 + GAMUT_SLACK);

/** How light the colour looks, from 0 to 1. */
export function lightness(color: HexColor): number {
  return toOklab(color).lightness;
}

/**
 * The same hue at another lightness. Screens cannot show every hue as strong
 * at every lightness, so the colour gets only as pale as it has to.
 */
export function withLightness(color: HexColor, target: number): HexColor {
  if (target <= 0) return "#000000";
  if (target >= 1) return "#ffffff";
  const { a, b } = toOklab(color);
  const at = (strength: number) =>
    toLinearRgb({ lightness: target, a: a * strength, b: b * strength });
  let strength = 1;
  if (!isShowable(at(1))) {
    let [low, high] = [0, 1];
    for (let round = 0; round < 12; round += 1) {
      strength = (low + high) / 2;
      if (isShowable(at(strength))) low = strength;
      else high = strength;
    }
    strength = low;
  }
  const [red, green, blue] = at(strength).map((value) =>
    fromLinear(Math.min(1, Math.max(0, value))),
  ) as unknown as Triple;
  return fromChannels([red, green, blue]);
}

/** A colour as `oklch(L C H)` or `oklch(L C H / A%)` writes it, the way globals.css does. */
export interface Oklch {
  lightness: number;
  chroma: number;
  hue: number;
  /** From 0 (clear) to 1 (solid). */
  alpha: number;
}

const OKLCH = /^oklch\((\d*\.?\d+) (\d*\.?\d+) (\d*\.?\d+)(?: \/ (\d*\.?\d+)%)?\)$/;

/** Only the plain form above: anything else is not a colour this app writes. */
export function parseOklch(value: string): Oklch | null {
  const match = OKLCH.exec(value);
  if (!match) return null;
  const [lightness, chroma, hue, percent] = match.slice(1).map(Number) as [
    number,
    number,
    number,
    number,
  ];
  if (lightness > 1 || (match[4] !== undefined && percent > 100)) return null;
  return { lightness, chroma, hue, alpha: match[4] === undefined ? 1 : percent / 100 };
}

function oklabOf({ lightness, chroma, hue }: Oklch): Oklab {
  const angle = (hue * Math.PI) / 180;
  return { lightness, a: chroma * Math.cos(angle), b: chroma * Math.sin(angle) };
}

/** Whether a screen that shows sRGB can show the colour as it is, without clipping it. */
export function isInSrgb(color: Oklch): boolean {
  return isShowable(toLinearRgb(oklabOf(color)));
}

/**
 * The solid colour an sRGB screen shows: channels outside it are clipped, as
 * browsers do. The alpha is left out; `blend` lays it over what is below.
 */
export function oklchToHex(color: Oklch): HexColor {
  const [red, green, blue] = toLinearRgb(oklabOf(color)).map((value) =>
    fromLinear(Math.min(1, Math.max(0, value))),
  ) as unknown as Triple;
  return fromChannels([red, green, blue]);
}

/** The strongest chroma up to `chroma` that sRGB can show at this lightness and hue. */
export function fitChroma(lightness: number, chroma: number, hue: number): number {
  if (isInSrgb({ lightness, chroma, hue, alpha: 1 })) return chroma;
  let [low, high] = [0, chroma];
  for (let round = 0; round < 16; round += 1) {
    const middle = (low + high) / 2;
    if (isInSrgb({ lightness, chroma: middle, hue, alpha: 1 })) low = middle;
    else high = middle;
  }
  return low;
}

const SHADE_STEP = 0.005;

/**
 * The colour itself when `accepts` takes it, else the closest lighter or
 * darker shade that it takes. Null when no shade of it will do.
 */
export function nearestShade(
  color: HexColor,
  accepts: (shade: HexColor) => boolean,
): HexColor | null {
  if (accepts(color)) return color;
  const start = lightness(color);
  for (let distance = SHADE_STEP; distance <= 1; distance += SHADE_STEP) {
    for (const target of [start - distance, start + distance]) {
      if (target < -SHADE_STEP || target > 1 + SHADE_STEP) continue;
      const shade = withLightness(color, target);
      if (accepts(shade)) return shade;
    }
  }
  return null;
}
