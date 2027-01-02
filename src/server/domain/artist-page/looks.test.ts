import { describe, expect, it } from "vitest";
import { contrast } from "../color";
import { ACCENTS, DEFAULT_ACCENT, DEFAULT_LOOK, inkOn, shortLine } from "./looks";

describe("the looks", () => {
  it("start with the small photo", () => {
    expect(DEFAULT_LOOK).toBe("classic");
    expect(ACCENTS[0]).toBe(DEFAULT_ACCENT);
  });

  it("have words on the colour that can be read, whatever the colour", () => {
    for (let red = 0; red < 256; red += 51) {
      for (let green = 0; green < 256; green += 51) {
        for (let blue = 0; blue < 256; blue += 51) {
          const color =
            `#${[red, green, blue].map((one) => one.toString(16).padStart(2, "0")).join("")}` as const;
          expect(contrast(color, inkOn(color))).toBeGreaterThanOrEqual(4.5);
        }
      }
    }
  });
});

describe("a line or two about the artist", () => {
  it("is the text of the profile when that is short", () => {
    expect(shortLine("Techno from Rotterdam.\nNew music every month.")).toBe(
      "Techno from Rotterdam.\nNew music every month.",
    );
    expect(shortLine("  ")).toBeNull();
    expect(shortLine(null)).toBeNull();
    const secret = "https://soundcloud.com/nova/night-drive/s-SeCrEt42";
    expect(shortLine(`${secret}\nTechno. ${secret}`)).toBe("Techno.");
  });

  it("is its first lines when that is long, and ends at a word", () => {
    const line = shortLine(`Nova Lights ${"makes techno ".repeat(60)}`)!;
    expect(line.length).toBeLessThanOrEqual(201);
    expect(line).toMatch(/(?:makes|techno)…$/);
  });

  it("ends at a sentence when one ends late enough", () => {
    const first = `${"Nova ".repeat(25)}plays.`;
    expect(shortLine(`${first} ${"More words ".repeat(40)}`)).toBe(first);
  });

  it("cuts words without spaces and never splits a letter", () => {
    const line = shortLine("🎧".repeat(300))!;
    expect(line.endsWith("🎧…")).toBe(true);
    expect(line.isWellFormed()).toBe(true);
  });

  it("has at most four lines", () => {
    expect(shortLine("a\nb\n\n\nc\nd\ne")).toBe("a\nb\nc\nd…");
  });
});
