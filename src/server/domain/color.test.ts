import { describe, expect, it } from "vitest";
import {
  blend,
  contrast,
  fitChroma,
  isHexColor,
  isInSrgb,
  lightness,
  luminance,
  nearestShade,
  oklchToHex,
  parseOklch,
  withLightness,
  type HexColor,
} from "./color";

describe("isHexColor", () => {
  it("takes six lower-case hex digits and nothing else", () => {
    expect(isHexColor("#ff7a1a")).toBe(true);
    for (const value of [
      "#FF7A1A",
      "#fff",
      "ff7a1a",
      "#ff7a1a;",
      "#ff7a1a\n",
      "red",
      "#ff7a1a}html{display:none",
      "",
    ]) {
      expect(isHexColor(value)).toBe(false);
    }
  });
});

describe("contrast", () => {
  it("matches WCAG's known values", () => {
    expect(contrast("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrast("#ffffff", "#ffffff")).toBe(1);
    // The well-known lightest grey that passes AA on white, and the next one that does not.
    expect(contrast("#767676", "#ffffff")).toBeGreaterThanOrEqual(4.5);
    expect(contrast("#777777", "#ffffff")).toBeLessThan(4.5);
    expect(luminance("#ff0000")).toBeCloseTo(0.2126, 4);
  });
});

describe("blend", () => {
  it("paints a see-through colour over another", () => {
    expect(blend("#000000", "#ffffff", 0.5)).toBe("#808080");
    expect(blend("#123456", "#ffffff", 0)).toBe("#123456");
    expect(blend("#123456", "#abcdef", 1)).toBe("#abcdef");
  });
});

describe("withLightness", () => {
  const colors: HexColor[] = ["#ff7a1a", "#ffff00", "#0000ff", "#00ff00", "#e0245e", "#808080"];

  it("gives the colour back at its own lightness", () => {
    for (const color of colors) {
      const same = withLightness(color, lightness(color));
      expect(contrast(same, color)).toBeLessThan(1.02);
    }
  });

  it("reaches the lightness asked for, from black to white", () => {
    for (const color of colors) {
      expect(withLightness(color, 0)).toBe("#000000");
      expect(withLightness(color, 1)).toBe("#ffffff");
      for (const target of [0.2, 0.4, 0.6, 0.8]) {
        expect(lightness(withLightness(color, target))).toBeCloseTo(target, 1);
      }
    }
  });
});

describe("nearestShade", () => {
  it("keeps a colour that is already fine", () => {
    expect(nearestShade("#123456", () => true)).toBe("#123456");
  });

  it("moves only as far as it must", () => {
    const readable = (shade: HexColor) => contrast(shade, "#ffffff") >= 4.5;
    const shade = nearestShade("#ffe600", readable);
    expect(shade).not.toBeNull();
    expect(contrast(shade ?? "#ffffff", "#ffffff")).toBeGreaterThanOrEqual(4.5);
    expect(contrast(shade ?? "#ffffff", "#ffffff")).toBeLessThan(4.8);
  });

  it("says so when no shade will do", () => {
    expect(nearestShade("#123456", () => false)).toBeNull();
  });
});

describe("parseOklch", () => {
  it("reads the forms globals.css writes", () => {
    expect(parseOklch("oklch(0.72 0.19 45)")).toEqual({
      lightness: 0.72,
      chroma: 0.19,
      hue: 45,
      alpha: 1,
    });
    expect(parseOklch("oklch(1 0.01 70 / 16%)")?.alpha).toBeCloseTo(0.16, 5);
    expect(parseOklch("oklch(1 0 0 / 4.5%)")?.alpha).toBeCloseTo(0.045, 5);
  });

  it("takes nothing else", () => {
    for (const value of [
      "oklch(0.72 0.19)",
      "oklch(1.2 0 0)",
      "oklch(0.5 0.1 40 / 120%)",
      "oklch(0.5 0.1 40);color:red",
      "rgb(0 0 0)",
      "var(--primary)",
      "",
    ]) {
      expect(parseOklch(value)).toBeNull();
    }
  });
});

describe("oklchToHex", () => {
  it("matches sRGB at the ends and for a primary", () => {
    const solid = (value: string) => {
      const color = parseOklch(value);
      if (!color) throw new Error(value);
      return oklchToHex(color);
    };
    expect(solid("oklch(1 0 0)")).toBe("#ffffff");
    expect(solid("oklch(0 0 0)")).toBe("#000000");
    expect(solid("oklch(0.628 0.2577 29.23)")).toBe("#ff0000");
  });

  it("clips what sRGB cannot show, as browsers do", () => {
    const neon = { lightness: 0.66, chroma: 0.29, hue: 302, alpha: 1 };
    expect(isInSrgb(neon)).toBe(false);
    expect(isHexColor(oklchToHex(neon))).toBe(true);
  });
});

describe("fitChroma", () => {
  it("keeps a chroma that fits and lowers one that does not", () => {
    expect(fitChroma(0.6, 0.05, 45)).toBe(0.05);
    const fitted = fitChroma(0.5, 0.3, 90);
    expect(fitted).toBeLessThan(0.3);
    expect(isInSrgb({ lightness: 0.5, chroma: fitted, hue: 90, alpha: 1 })).toBe(true);
  });
});
