import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  APP_ACCENTS,
  APP_THEMES,
  appearanceCss,
  appearanceInputSchema,
  appearanceVariables,
  colorSchemeOf,
  contrastChecks,
  DEFAULT_APPEARANCE,
  lookOf,
  lookVariables,
  ownAccentOf,
  paletteOf,
  storedAppearanceSchema,
  STUDIO_BASE,
  THEME_VARIABLES,
  visitorAppearance,
  type AppAccent,
} from "./app-theme";
import { siteThemeCookie, siteThemeOf } from "./site-theme";
import { isInSrgb, parseOklch } from "./color";

const ACCENT_CHOICES: (AppAccent | null)[] = [null, ...APP_ACCENTS];

describe("contrast", () => {
  it.each(APP_THEMES)("%s passes every check, with every accent", (theme) => {
    for (const accent of ACCENT_CHOICES) {
      const failing = contrastChecks(theme, accent)
        .filter((check) => check.ratio < check.minimum)
        .map((check) => `${accent ?? "own"}: ${check.name} ${check.ratio.toFixed(2)}`);
      expect(failing).toEqual([]);
    }
  });

  it("checks the focus ring as it is drawn, at half strength", () => {
    const names = contrastChecks("daylight", null).map((check) => check.name);
    expect(names).toContain("ring/50 on background");
    expect(names).toContain("ring/50 on card");
  });

  it("asks AAA of every text in High contrast, and AA of the rest", () => {
    for (const check of contrastChecks("contrast", null)) {
      expect(check.minimum).toBe(check.kind === "text" ? 7 : 3);
    }
    for (const check of contrastChecks("daylight", "gold")) {
      expect(check.minimum).toBe(check.kind === "text" ? 4.5 : 3);
    }
  });
});

describe("palettes", () => {
  it("are whole, and every value is an oklch colour", () => {
    for (const theme of APP_THEMES) {
      for (const accent of ACCENT_CHOICES) {
        const palette = paletteOf({ theme, accent });
        for (const name of THEME_VARIABLES) {
          expect(parseOklch(palette[name]), `${theme}/${accent}: ${name}`).not.toBeNull();
        }
      }
    }
  });

  it("make accents that every screen shows as checked", () => {
    for (const theme of APP_THEMES) {
      for (const accent of APP_ACCENTS) {
        if (accent === ownAccentOf(theme)) continue;
        const color = parseOklch(paletteOf({ theme, accent }).primary);
        expect(color && isInSrgb(color), `${theme}/${accent}`).toBe(true);
      }
    }
  });

  it("keep High contrast accents clear colours, not near white", () => {
    for (const accent of ["orange", "pink", "purple", "blue"] as const) {
      const color = parseOklch(paletteOf({ theme: "contrast", accent }).primary);
      expect(color?.lightness, accent).toBeLessThanOrEqual(0.8);
      expect(color?.chroma, accent).toBeGreaterThanOrEqual(0.12);
    }
  });

  it("treat the theme's own accent as no choice", () => {
    for (const theme of APP_THEMES) {
      expect(paletteOf({ theme, accent: ownAccentOf(theme) })).toEqual(
        paletteOf({ theme, accent: null }),
      );
    }
  });

  it("swap the two colours when the accent is the second colour's", () => {
    const studio = paletteOf({ theme: "studio", accent: null });
    const purple = paletteOf({ theme: "studio", accent: "purple" });
    expect(parseOklch(purple.primary)?.hue).toBe(302);
    expect(parseOklch(purple.signal)?.hue).toBe(parseOklch(studio.primary)?.hue);
  });

  it("keep Studio as globals.css has it for recipient pages", () => {
    const css = readFileSync(new URL("../../app/globals.css", import.meta.url), "utf8");
    const block = /\.dark,\s*\.studio-scope\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
    const declared = Object.fromEntries(
      [...block.matchAll(/--([a-z0-9-]+):\s*([^;]+);/g)].map((match) => [match[1], match[2]]),
    );
    for (const name of THEME_VARIABLES) {
      expect(declared[name], name).toBe(STUDIO_BASE[name]);
    }
  });
});

describe("a visitor's choice", () => {
  it("is Daylight for light, and Studio for anything else a cookie may hold", () => {
    expect(visitorAppearance(siteThemeOf("light")).theme).toBe("daylight");
    expect(siteThemeOf("dark")).toBe("dark");
    for (const other of ["midnight", "", "light;}", undefined, null]) {
      expect(siteThemeOf(other)).toBeNull();
    }
    expect(visitorAppearance("dark")).toEqual(DEFAULT_APPEARANCE);
    expect(visitorAppearance(null)).toEqual(DEFAULT_APPEARANCE);
  });

  it("stays a year on this site, and only over HTTPS where there is HTTPS", () => {
    expect(siteThemeCookie("light", true)).toBe(
      "linktrack_site_theme=light; Path=/; Max-Age=31536000; SameSite=Lax; Secure",
    );
    expect(siteThemeCookie("dark", false)).not.toContain("Secure");
  });
});

describe("appearanceCss", () => {
  it("stays off pages that carry an artist's own look", () => {
    const css = appearanceCss({ theme: "daylight", accent: "teal", pixelFont: true });
    expect(css.startsWith(":root:not(:has([data-own-look])){")).toBe(true);
    expect(css).toContain("--app-theme:daylight");
  });

  it("offers a visitor the other of light and dark, and an account neither", () => {
    const light = appearanceCss(visitorAppearance("light"), true);
    expect(light).toContain("--offer-light:none;--offer-dark:flex;--theme-switch:flex");
    const dark = appearanceCss(visitorAppearance("dark"), true);
    expect(dark).toContain("--offer-light:flex;--offer-dark:none;--theme-switch:flex");
    expect(appearanceCss(visitorAppearance("light"))).toContain("--theme-switch:none");
  });

  it("sets every variable, so a later sheet replaces an earlier one whole", () => {
    const css = appearanceCss(DEFAULT_APPEARANCE);
    for (const name of THEME_VARIABLES) expect(css).toContain(`--${name}:`);
    expect(css).toContain("--display-font:initial");
    expect(appearanceCss({ ...DEFAULT_APPEARANCE, pixelFont: false })).toContain(
      "--display-font:var(--font-geist-sans)",
    );
  });

  it("holds nothing but declarations of known values", () => {
    for (const theme of APP_THEMES) {
      const look = Object.entries(lookVariables(lookOf(theme))).map(
        ([name, value]) => `${name}:${value}`,
      );
      for (const accent of ACCENT_CHOICES) {
        const css = appearanceCss({ theme, accent, pixelFont: false });
        const body = /^[^{]+\{([^}]*)\}\n$/.exec(css)?.[1];
        expect(body).toBeDefined();
        for (const declaration of body?.split(";") ?? []) {
          if (look.includes(declaration)) continue;
          if (declaration === `color-scheme:${colorSchemeOf(theme)}`) continue;
          expect(declaration).toMatch(
            /^--[a-z0-9-]+:(oklch\([0-9. /%]+\)|initial|var\(--font-geist-sans\)|[a-z]+)$/,
          );
        }
      }
    }
  });
});

describe("the browser's own parts", () => {
  it("are light in Daylight and dark in every other theme", () => {
    for (const theme of APP_THEMES) {
      const scheme = theme === "daylight" ? "light" : "dark";
      expect(colorSchemeOf(theme), theme).toBe(scheme);
      expect(appearanceCss({ theme, accent: null, pixelFont: true })).toContain(
        `;color-scheme:${scheme};`,
      );
    }
  });

  it("are dark on recipient parts of a page (.studio-scope)", () => {
    const css = readFileSync(new URL("../../app/globals.css", import.meta.url), "utf8");
    const block = /\.dark,\s*\.studio-scope\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(block).toContain("color-scheme: dark;");
    expect(block).toContain("--text-glow: initial;");
  });
});

describe("the glow of the green line", () => {
  it("is left out in light themes, where it looks like a smudge", () => {
    for (const theme of APP_THEMES) {
      expect(appearanceVariables({ theme, accent: null, pixelFont: true })["--text-glow"]).toBe(
        theme === "daylight" ? "none" : "initial",
      );
    }
  });
});

describe("looks", () => {
  it("make Midnight the smooth one, and keep the others pixel", () => {
    expect(APP_THEMES.map((theme) => [theme, lookOf(theme)])).toEqual([
      ["studio", "pixel"],
      ["daylight", "pixel"],
      ["midnight", "smooth"],
      ["contrast", "pixel"],
    ]);
  });

  it("give a smooth theme the plain font, whatever the pixel font choice", () => {
    for (const pixelFont of [true, false]) {
      expect(appearanceVariables({ theme: "midnight", accent: null, pixelFont })).toMatchObject({
        "--display-font": "var(--font-geist-sans)",
      });
    }
    expect(appearanceVariables({ theme: "studio", accent: null, pixelFont: true })).toMatchObject({
      "--display-font": "initial",
    });
  });

  it("round a smooth theme's corners and soften its edges and motion", () => {
    const smooth = appearanceVariables({ theme: "midnight", accent: null, pixelFont: true });
    expect(smooth["--radius"]).not.toBe("0rem");
    expect(smooth["--box-edges"]).toContain("var(--pixel-edge)");
    expect(smooth["--motion-ease"]).not.toContain("steps");
    expect(smooth).toMatchObject({ "--pixel-icon": "none", "--line-icon": "block" });
    expect(appearanceCss({ theme: "midnight", accent: "pink", pixelFont: true })).toContain(
      `--radius:${smooth["--radius"]}`,
    );
  });

  it("draw no retro dot grid in a smooth theme", () => {
    for (const accent of ACCENT_CHOICES) {
      expect(parseOklch(paletteOf({ theme: "midnight", accent })["grid-dot"])?.alpha).toBe(0);
    }
  });

  it("keep the pixel themes exactly as globals.css draws them", () => {
    for (const theme of ["studio", "daylight", "contrast"] as const) {
      const variables = appearanceVariables({ theme, accent: null, pixelFont: true });
      expect(variables["--radius"]).toBe("0rem");
      for (const [name, value] of Object.entries(lookVariables("pixel"))) {
        if (name !== "--radius") expect(value, name).toBe("initial");
        expect(variables[name as keyof typeof variables]).toBe(value);
      }
    }
  });

  it("reset every look variable on recipient parts of a page (.studio-scope)", () => {
    const css = readFileSync(new URL("../../app/globals.css", import.meta.url), "utf8");
    const block = /\.dark,\s*\.studio-scope\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
    for (const [name, value] of Object.entries(lookVariables("pixel"))) {
      expect(block, name).toContain(`${name}: ${value};`);
    }
  });
});

describe("the logo", () => {
  const BRAND = { "--logo-center": "initial", "--logo-middle": "initial" };

  it("keeps LinkTrack's own colours in Studio's orange", () => {
    for (const accent of [null, "orange"] as const) {
      expect(appearanceVariables({ theme: "studio", accent, pixelFont: true })).toMatchObject({
        ...BRAND,
        "--logo-edge": "initial",
        "--logo-ink": "initial",
      });
    }
  });

  it("takes the main colour of every other theme and accent", () => {
    for (const theme of APP_THEMES) {
      for (const accent of ACCENT_CHOICES) {
        if (theme === "studio" && (accent === null || accent === "orange")) continue;
        const logo = appearanceVariables({ theme, accent, pixelFont: true });
        const { primary } = paletteOf({ theme, accent });
        const name = `${theme} ${accent}`;
        expect(logo["--logo-middle"], name).toBe(primary);
        const light = (value: string) => parseOklch(value)?.lightness ?? 0;
        expect(light(logo["--logo-center"]), name).toBeGreaterThan(light(primary));
        expect(light(logo["--logo-edge"]), name).toBeLessThan(light(primary));
      }
    }
  });

  it("is checked for its waveform standing out, on the whole tile", () => {
    for (const theme of APP_THEMES) {
      for (const accent of ACCENT_CHOICES) {
        const checks = contrastChecks(theme, accent).filter(({ name }) => name.includes("logo"));
        expect(checks).toHaveLength(3);
        for (const { name, ratio } of checks) {
          expect(ratio, `${theme} ${accent} ${name}`).toBeGreaterThanOrEqual(3);
        }
      }
    }
  });

  it("is LinkTrack's own on recipient parts of a page", () => {
    const css = readFileSync(new URL("../../app/globals.css", import.meta.url), "utf8");
    const block = /\.dark,\s*\.studio-scope\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
    for (const name of ["center", "middle", "edge", "ink"]) {
      expect(block).toContain(`--logo-${name}: initial;`);
    }
  });
});

describe("appearanceInputSchema", () => {
  it("reads the form, where an unticked box sends nothing", () => {
    expect(
      appearanceInputSchema.parse({ theme: "midnight", accent: "theme", pixelFont: "on" }),
    ).toEqual({ theme: "midnight", accent: null, pixelFont: true });
    expect(appearanceInputSchema.parse({ theme: "contrast", accent: "gold" })).toEqual({
      theme: "contrast",
      accent: "gold",
      pixelFont: false,
    });
  });

  it("refuses anything else", () => {
    for (const input of [
      {},
      { theme: "neon", accent: "theme" },
      { theme: "studio", accent: "#ff0000" },
      { theme: "studio", accent: "theme", pixelFont: "yes" },
    ]) {
      expect(appearanceInputSchema.safeParse(input).success).toBe(false);
    }
  });
});

describe("storedAppearanceSchema", () => {
  it("falls back to the default for what this version does not know", () => {
    expect(
      storedAppearanceSchema.parse({ theme: "neon", accent: "plaid", pixelFont: false }),
    ).toEqual({ theme: "studio", accent: null, pixelFont: false });
  });
});
