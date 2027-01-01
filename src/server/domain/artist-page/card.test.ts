import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { readCardFont, setText } from "./card";

const font = (name: string, file: string) =>
  readCardFont(name, readFileSync(`public/fonts/${file}-card-v1.ttf`));
const fonts = [font("Anton", "anton"), font("Open Sans", "open-sans-bold")];
const box = { width: 560, height: 330, max: 170, min: 40 };
const set = (text: string, changes: Partial<typeof box> = {}) =>
  setText(text, fonts, { ...box, ...changes });

describe("readCardFont", () => {
  it("knows its letters and how wide they are", () => {
    const [anton, sans] = fonts;
    expect(anton?.widths.has("Ł".codePointAt(0)!)).toBe(true);
    expect(anton?.widths.has("Ж".codePointAt(0)!)).toBe(false);
    expect(sans?.widths.has("ש".codePointAt(0)!)).toBe(true);
    const width = (letter: string) => sans?.widths.get(letter.codePointAt(0)!) ?? 0;
    expect(width("W")).toBeGreaterThan(width("i") * 2);
  });
});

describe("setText", () => {
  it("is as large as the box lets it be", () => {
    const short = set("Nova");
    expect(short).toMatchObject({ font: "Anton", size: 170, lines: ["Nova"] });
    const long = set("The Very Long Name Of A Group From Somewhere");
    expect(long?.size).toBeLessThan(120);
    expect(long?.lines.length).toBeGreaterThan(1);
    expect(long?.lines.join(" ")).toBe("The Very Long Name Of A Group From Somewhere");
    expect((long?.size ?? 0) * (long?.lead ?? 0) * (long?.lines.length ?? 0)).toBeLessThan(331);
  });

  it("breaks a word that is wider than the box, and loses no letter", () => {
    const word = "Donaudampfschifffahrtsgesellschaftskapitaen";
    const text = set(word, { width: 300 });
    expect(text?.size).toBe(40);
    expect(text?.lines.join("")).toBe(word);
  });

  it("cuts what does not fit, with three dots", () => {
    const text = set("word ".repeat(60), { width: 300, height: 100, max: 40 });
    expect(text?.lines).toHaveLength(2);
    expect(text?.lines[1]).toMatch(/^word( word)*…$/);
  });

  it("takes the first typeface that has every letter", () => {
    expect(set("Łódź Ćmą")?.font).toBe("Anton");
    expect(set("Артём Ночь")?.font).toBe("Open Sans");
    expect(set("Ωμέγα Ήλιος")?.font).toBe("Open Sans");
  });

  it("writes Hebrew from right to left", () => {
    // The letters in the order in which they stand in the picture, from the left.
    const drawn = (text: string) => set(text, { max: 40, width: 1000 })?.lines;
    expect(drawn("נובה לייטס")).toEqual(["סטייל הבונ"]);
    expect(drawn("שלום DJ Nova עולם")).toEqual(["םלוע DJ Nova םולש"]);
    expect(drawn("נובה (לייב)")).toEqual(["(בייל) הבונ"]);
    expect(drawn("DJ נובה לייטס")).toEqual(["DJ סטייל הבונ"]);
    expect(set("נובה לייטס", { max: 170, width: 420 })?.lines).toEqual(["הבונ", "סטייל"]);
  });

  it("leaves out pictures in the text", () => {
    expect(set("Nova 🎧 Lights ❤️")?.lines.join(" ")).toBe("Nova Lights");
  });

  it.each([
    ["Arabic, whose letters join", "ليل"],
    ["Japanese", "夜の光"],
    ["one letter that is missing", "Nova 光"],
    ["numbers inside a Hebrew word", "נובה90"],
    ["only a picture", "🎧"],
    ["nothing", "  "],
  ])("says no to %s", (_what, text) => {
    expect(set(text)).toBeNull();
  });
});
