import { describe, expect, it } from "vitest";
import { blend, contrast, luminance, type HexColor } from "./color";
import {
  LOOK_BACKGROUNDS,
  lookOf,
  MIN_TEXT_CONTRAST,
  READY_LOOKS,
  type LookPalette,
  type SavedLook,
} from "./listening-look";
import {
  artistBackdropPath,
  BACKDROP_KINDS,
  backdropOf,
  backdropLimits,
  backdropLookOf,
  fitBackdrop,
  HEADING_FONTS,
  headingFontValue,
  isBackdropSize,
  PAGE_TEXT,
  shownStyleOf,
  styleCss,
  styleInputSchema,
} from "./listening-style";

/** 7 steps per channel: 343 colours from black to white, through every hue. */
function* someColors(): Generator<HexColor> {
  const steps = ["00", "2a", "55", "80", "aa", "d4", "ff"];
  for (const red of steps) {
    for (const green of steps) {
      for (const blue of steps) yield `#${red}${green}${blue}`;
    }
  }
}

/** What the page shows behind its text: any picture under the tinted layer. */
function groundsBehind(palette: LookPalette, tint: number): HexColor[] {
  // The darkest and the lightest pixel a picture can have; everything else lies between.
  return (["#000000", "#ffffff", "#808080", "#ff0000", "#00ff00", "#0000ff"] as const).map(
    (pixel) => blend(pixel, palette.background, tint),
  );
}

describe("backdropLookOf", () => {
  it.each(LOOK_BACKGROUNDS)(
    "keeps every word on the page readable over any picture on %s",
    (background) => {
      const failures: string[] = [];
      for (const accent of someColors()) {
        const { palette, tint } = backdropLookOf({ accent, background });
        const grounds = groundsBehind(palette, tint);
        for (const name of PAGE_TEXT) {
          const text = palette[name];
          for (const ground of grounds) {
            const ratio = contrast(text, ground);
            if (ratio < MIN_TEXT_CONTRAST) {
              failures.push(`${accent} ${name} on ${ground}: ${ratio.toFixed(2)}`);
            }
          }
          // Between the darkest and the lightest picture there is no colour equal to the text.
          const [darkest = 0, lightest = 0] = [grounds[0], grounds[1]].map((ground) =>
            ground ? luminance(ground) : 0,
          );
          const level = luminance(text);
          if (level >= darkest && level <= lightest) failures.push(`${accent} ${name} in between`);
        }
        // Boxes on the page stay as readable as without a picture.
        for (const name of PAGE_TEXT) {
          for (const box of [palette.card, palette.muted]) {
            const ratio = contrast(palette[name], box);
            if (ratio < MIN_TEXT_CONTRAST) failures.push(`${accent} ${name} on a box`);
          }
        }
      }
      expect(failures.slice(0, 10)).toEqual([]);
    },
  );

  it("lets the picture show through: the tinted layer is never solid", () => {
    for (const background of LOOK_BACKGROUNDS) {
      const { tint } = backdropLookOf({ accent: "#ff7420", background });
      expect(tint).toBeGreaterThanOrEqual(0.5);
      expect(tint).toBeLessThanOrEqual(0.85);
    }
  });

  it("changes only what has to change for the ready-made looks", () => {
    for (const { accent, background } of READY_LOOKS) {
      const look = { accent, background };
      const plain = lookOf(look).palette;
      const { palette } = backdropLookOf(look);
      expect(palette.background).toBe(plain.background);
      expect(palette.card).toBe(plain.card);
      expect(palette.primary).toBe(plain.primary);
      expect(palette.foreground).toBe(plain.foreground);
    }
  });
});

describe("headingFontValue", () => {
  it("names a font the app loads, never anything else", () => {
    for (const font of HEADING_FONTS) {
      expect(headingFontValue(font)).toMatch(/^var\(--font-[a-z-]+\)$/);
    }
    expect(headingFontValue("pixel")).toBe("var(--font-geist-pixel-square)");
  });
});

describe("styleCss", () => {
  it("is empty for the default font on a plain page", () => {
    expect(styleCss({ font: "pixel", tint: null })).toBe("");
  });

  it("sets the heading font and the tint, and nothing else", () => {
    expect(styleCss({ font: "serif", tint: 0.78 })).toBe(
      "html.dark{--heading-font:var(--font-heading-serif);--backdrop-tint:0.78}",
    );
  });

  it("refuses a tint that is not a share between 0 and 1", () => {
    expect(() => styleCss({ font: "pixel", tint: 2 })).toThrow();
    expect(() => styleCss({ font: "pixel", tint: Number.NaN })).toThrow();
  });
});

describe("backdrop pictures", () => {
  it("fits a picture within the limits, in its own shape, never enlarged", () => {
    expect(fitBackdrop({ width: 4000, height: 3000 })).toEqual({ width: 1920, height: 1440 });
    expect(fitBackdrop({ width: 1000, height: 3000 })).toEqual({ width: 640, height: 1920 });
    expect(fitBackdrop({ width: 800, height: 600 })).toEqual({ width: 800, height: 600 });
  });

  it("keeps only pictures that are large enough to fill a phone", () => {
    expect(isBackdropSize({ width: 1920, height: 1080 })).toBe(true);
    expect(isBackdropSize({ width: 1921, height: 1080 })).toBe(false);
    expect(isBackdropSize({ width: backdropLimits.minSide - 1, height: 1080 })).toBe(false);
  });

  it("is served from a random id", () => {
    expect(artistBackdropPath("abc")).toBe("/artist-background/abc");
  });
});

describe("backdropOf", () => {
  const picture = { id: "p".repeat(22), width: 1600, height: 900 };
  const lookWith = (backdrop: SavedLook["style"]["backdrop"]): SavedLook => ({
    accent: "#ff7420",
    background: "black",
    logo: null,
    style: { font: "pixel", backdrop },
  });
  const artwork = "/c/token/artwork?track=1";

  it("shows nothing without a look, or on a plain page", () => {
    expect(backdropOf(null, artwork)).toBeNull();
    expect(backdropOf(lookWith({ kind: "plain" }), artwork)).toBeNull();
  });

  it("shows the artist's own picture sharp, whatever the artwork", () => {
    const expected = { src: artistBackdropPath(picture.id), blur: false };
    expect(backdropOf(lookWith({ kind: "picture", picture }), artwork)).toEqual(expected);
    expect(backdropOf(lookWith({ kind: "picture", picture }), null)).toEqual(expected);
  });

  it("blurs the page's artwork, and shows nothing when no track has any", () => {
    expect(backdropOf(lookWith({ kind: "artwork" }), artwork)).toEqual({
      src: artwork,
      blur: true,
    });
    expect(backdropOf(lookWith({ kind: "artwork" }), null)).toBeNull();
  });
});

describe("shownStyleOf", () => {
  const picture = { id: "p".repeat(22), width: 1600, height: 900 };

  it("gives the page what the plan includes", () => {
    const saved = { font: "serif" as const, backdrop: { kind: "picture" as const, picture } };
    expect(shownStyleOf(saved, true)).toEqual(saved);
    expect(shownStyleOf(saved, false)).toEqual({ font: "pixel", backdrop: { kind: "plain" } });
  });
});

describe("styleInputSchema", () => {
  const blob = new Blob([new Uint8Array(10)]);

  it("accepts every font and backdrop", () => {
    for (const font of HEADING_FONTS) {
      for (const backdrop of BACKDROP_KINDS) {
        const parsed = styleInputSchema.safeParse({
          headingFont: font,
          backdrop,
          backdropChange: backdrop === "picture" ? "replace" : "keep",
          ...(backdrop === "picture" ? { backdropPicture: blob } : {}),
        });
        expect(parsed.success, `${font} ${backdrop}`).toBe(true);
      }
    }
  });

  it("starts from the defaults when the form says nothing", () => {
    expect(styleInputSchema.parse({})).toEqual({
      headingFont: "pixel",
      backdrop: "plain",
      backdropChange: "keep",
    });
  });

  it("refuses an unknown font, a new picture without a file and a file too large", () => {
    expect(styleInputSchema.safeParse({ headingFont: "comic" }).success).toBe(false);
    expect(
      styleInputSchema.safeParse({ backdrop: "picture", backdropChange: "replace" }).success,
    ).toBe(false);
    const huge = new Blob([new Uint8Array(backdropLimits.maxBytes + 1)]);
    expect(
      styleInputSchema.safeParse({
        backdrop: "picture",
        backdropChange: "replace",
        backdropPicture: huge,
      }).success,
    ).toBe(false);
  });
});
