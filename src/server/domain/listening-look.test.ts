import { describe, expect, it } from "vitest";
import { blend, contrast, type HexColor } from "./color";
import {
  CHOSEN_TINT,
  LINKTRACK_LOOK,
  logoPlate,
  isLightBackground,
  LOOK_BACKGROUNDS,
  LOOK_VARIABLES,
  lookCss,
  lookInputSchema,
  lookOf,
  lookStyle,
  MIN_BUTTON_CONTRAST,
  MIN_TEXT_CONTRAST,
  READY_LOOKS,
  type LookPalette,
} from "./listening-look";
import { logoLimits } from "./listening-logo";

/** 11 steps per channel: 1,331 colours from black to white, through every hue. */
function* everyColor(): Generator<HexColor> {
  const steps = Array.from({ length: 11 }, (_, index) =>
    Math.round(index * 25.5)
      .toString(16)
      .padStart(2, "0"),
  );
  for (const red of steps) {
    for (const green of steps) {
      for (const blue of steps) yield `#${red}${green}${blue}`;
    }
  }
}

/** Every pair of colours that a recipient's page puts on top of each other. */
function textPairs(palette: LookPalette): [string, HexColor, HexColor][] {
  const { background, card, muted, primary, success, destructive, input } = palette;
  const grounds = { background, card, muted };
  return [
    ...Object.entries(grounds).flatMap(([name, base]): [string, HexColor, HexColor][] => [
      [`text on ${name}`, palette.foreground, base],
      [`quiet text on ${name}`, palette["muted-foreground"], base],
      [`accent text on ${name}`, palette["primary-ink"], base],
    ]),
    ["text in a field", palette.foreground, blend(background, input, 0.5)],
    ["hint in a field", palette["muted-foreground"], blend(card, input, 0.3)],
    ["button label", palette["primary-foreground"], primary],
    ["hovered button label", palette["primary-foreground"], palette["primary-hover"]],
    ["chosen answer", palette["primary-ink"], blend(card, primary, CHOSEN_TINT)],
    ["chosen yes", success, blend(card, success, CHOSEN_TINT)],
    ["error", destructive, background],
    ["error in a box", blend(card, destructive, 0.9), card],
    ["text on secondary", palette["secondary-foreground"], palette.secondary],
  ];
}

describe("lookOf", () => {
  it.each(LOOK_BACKGROUNDS)("is readable with every colour on %s", (background) => {
    const failures: string[] = [];
    for (const accent of everyColor()) {
      const { palette } = lookOf({ accent, background });
      for (const [name, above, below] of textPairs(palette)) {
        const ratio = contrast(above, below);
        if (ratio < MIN_TEXT_CONTRAST) failures.push(`${accent} ${name}: ${ratio.toFixed(2)}`);
      }
      for (const base of [palette.background, palette.card]) {
        const button = contrast(palette.primary, base);
        if (button < MIN_BUTTON_CONTRAST) failures.push(`${accent} button: ${button.toFixed(2)}`);
        // WCAG 1.4.11: what is not text but carries meaning.
        const played = contrast(palette["waveform-played"], base);
        if (played < 3) failures.push(`${accent} played: ${played.toFixed(2)}`);
        const focus = contrast(blend(base, palette.ring, 0.5), base);
        if (focus < 3) failures.push(`${accent} focus ring: ${focus.toFixed(2)}`);
      }
      const halves = contrast(palette["waveform-played"], palette["waveform-unplayed"]);
      if (halves < 2) failures.push(`${accent} waveform halves: ${halves.toFixed(2)}`);
    }
    expect(failures.slice(0, 10)).toEqual([]);
  });

  it("keeps a colour that works exactly as the artist picked it", () => {
    const { palette, changes } = lookOf({ accent: "#5ad1ff", background: "night" });
    expect(palette.primary).toBe("#5ad1ff");
    expect(palette["primary-ink"]).toBe("#5ad1ff");
    expect(changes).toEqual({ button: "same", text: "same" });
  });

  it("uses a darker yellow for text on a light page, and says so", () => {
    const { palette, changes } = lookOf({ accent: "#ffd400", background: "cream" });
    expect(changes.text).toBe("darker");
    expect(palette["primary-foreground"]).toBe("#000000");
    // Still a yellow, not grey or brown mud: red and green stay far above blue.
    expect(palette["primary-ink"]).toMatch(/^#[4-9a].[3-9a].00$/);
  });

  it("lightens a colour that would vanish on a dark page, and says so", () => {
    expect(lookOf({ accent: "#0b0908", background: "black" }).changes).toEqual({
      button: "lighter",
      text: "lighter",
    });
    const blue = lookOf({ accent: "#0000ff", background: "black" });
    expect(blue.palette.primary).toBe("#0000ff");
    expect(blue.changes).toEqual({ button: "same", text: "lighter" });
  });

  it("needs no change for the ready-made looks and LinkTrack's own", () => {
    for (const look of [LINKTRACK_LOOK, ...READY_LOOKS]) {
      expect(lookOf(look).changes).toEqual({ button: "same", text: "same" });
    }
  });
});

describe("lookCss", () => {
  const { palette } = lookOf(LINKTRACK_LOOK);

  it("writes one rule with nothing but colours in it", () => {
    const css = lookCss(palette);
    expect(css).toMatch(/^html\.dark\{color-scheme:dark;(?:--[a-z-]+:#[0-9a-f]{6};?)+\}$/);
    for (const name of LOOK_VARIABLES) expect(css).toContain(`--${name}:${palette[name]}`);
  });

  it("tells the browser whether the page is light or dark", () => {
    for (const background of LOOK_BACKGROUNDS) {
      const css = lookCss(lookOf({ ...LINKTRACK_LOOK, background }).palette);
      const scheme = isLightBackground(background) ? "light" : "dark";
      expect(css, background).toContain(`{color-scheme:${scheme};`);
    }
  });

  it("refuses anything that is not a colour", () => {
    const forged = { ...palette, primary: "red}body{display:none" as HexColor };
    expect(() => lookCss(forged)).toThrow("not a colour: --primary");
  });

  it("gives the same values for one part of a page", () => {
    expect(lookStyle(palette)["--primary"]).toBe(palette.primary);
    expect(Object.keys(lookStyle(palette))).toHaveLength(LOOK_VARIABLES.length);
  });
});

describe("logoPlate", () => {
  it("puts a plate behind a logo only where it would vanish", () => {
    expect(logoPlate("light", "cream")).toBe("dark");
    expect(logoPlate("light", "night")).toBeNull();
    expect(logoPlate("dark", "night")).toBe("light");
    expect(logoPlate("dark", "white")).toBeNull();
    expect(logoPlate("any", "white")).toBeNull();
    expect(logoPlate("any", "black")).toBeNull();
  });
});

describe("lookInputSchema", () => {
  const valid = { accent: "#FF7A1A", background: "night", logoChange: "keep" };

  it("takes a colour in any case and stores it in lower case", () => {
    expect(lookInputSchema.parse(valid)).toMatchObject({ accent: "#ff7a1a", logoTone: "any" });
  });

  it("refuses anything else", () => {
    for (const bad of [
      { accent: "red" },
      { accent: "#ff7a1a;}" },
      { accent: undefined },
      { background: "url(https://example.com)" },
      { logoChange: "replace" },
      { logoChange: "other" },
      { logoChange: "replace", logo: new Blob([]) },
      { logoChange: "replace", logo: new Blob([new Uint8Array(logoLimits.maxBytes + 1)]) },
      { logoTone: "loud" },
    ]) {
      expect(lookInputSchema.safeParse({ ...valid, ...bad }).success).toBe(false);
    }
  });
});
