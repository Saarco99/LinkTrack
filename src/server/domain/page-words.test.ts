import { describe, expect, it } from "vitest";
import {
  benefitsUsedBy,
  isEmptyPageWords,
  PAGE_WORD_KEYS,
  pageWordLimits,
  pageWordsInputSchema,
  pageWordsSchema,
  passingWords,
  shownWordsOf,
  wordErrorsOf,
} from "./page-words";

const plain = { font: "pixel", backdrop: "plain" } as const;

describe("pageWordsSchema", () => {
  it("keeps the words the artist typed, trimmed", () => {
    expect(
      pageWordsSchema.parse({ question: "  Gonna spin it?  ", yes: "Spinning it", no: "Pass" }),
    ).toEqual({ question: "Gonna spin it?", yes: "Spinning it", no: "Pass" });
  });

  it("drops empty words, so the page uses its own text for them", () => {
    expect(pageWordsSchema.parse({ question: "", maybe: "   ", yes: "Yes!" })).toEqual({
      yes: "Yes!",
    });
    expect(pageWordsSchema.parse({})).toEqual({});
  });

  it("limits each word to its length: question 80, buttons 24, the rest 40", () => {
    expect(pageWordLimits).toEqual({
      question: 80,
      yes: 24,
      maybe: 24,
      no: 24,
      feedbackHeading: 40,
      rating: 40,
      preferredVersion: 40,
      comment: 40,
    });
    for (const key of PAGE_WORD_KEYS) {
      const max = pageWordLimits[key];
      expect(pageWordsSchema.safeParse({ [key]: "a".repeat(max) }).success).toBe(true);
      expect(pageWordsSchema.safeParse({ [key]: "a".repeat(max + 1) }).success).toBe(false);
    }
  });

  it("refuses HTML, line breaks and other control characters", () => {
    for (const text of ["<b>Yes</b>", "Yes >", "Yes\nplease", "Tab\there", "a\u0000b"]) {
      expect(pageWordsSchema.safeParse({ yes: text }).success).toBe(false);
    }
  });

  it("takes out marks nobody sees, which come along with pasted text", () => {
    const marks = [0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066, 0x2067, 0x2068, 0x2069];
    for (const mark of marks.map((code) => String.fromCodePoint(code))) {
      expect(pageWordsSchema.parse({ yes: `${mark}Yes ${mark}please` })).toEqual({
        yes: "Yes please",
      });
    }
    for (const separator of ["\u2028", "\u2029"]) {
      expect(pageWordsSchema.parse({ yes: `Yes${separator}please${separator}` })).toEqual({
        yes: "Yes please",
      });
    }
    // They do not count toward the limit either.
    const max = pageWordLimits.yes;
    expect(pageWordsSchema.parse({ yes: `\u202b${"a".repeat(max)}\u202c` })).toEqual({
      yes: "a".repeat(max),
    });
  });

  it("refuses text with nothing to see", () => {
    for (const text of ["\u200b", "\u200d", "\u2060\u200e", "\u3164", "\u2800"]) {
      expect(pageWordsSchema.safeParse({ yes: text }).success).toBe(false);
    }
  });

  it("keeps emoji and scripts that are written with joiners", () => {
    for (const text of ["👩\u200d🎤 yes", "❤️", "می\u200cخواهم", "אנגן את זה", "क\u094d\u200dष"]) {
      expect(pageWordsSchema.parse({ yes: text })).toEqual({ yes: text });
    }
  });

  it("refuses words it does not know and text that is not a string", () => {
    expect(pageWordsSchema.safeParse({ title: "Hi" }).success).toBe(false);
    expect(pageWordsSchema.safeParse({ yes: 3 }).success).toBe(false);
    expect(pageWordsSchema.safeParse([]).success).toBe(false);
  });
});

describe("passingWords", () => {
  it("keeps the good words next to one that does not pass", () => {
    const raw = { yes: "Fine", no: "<b>No</b>", title: "Hi", rating: 3 };
    expect(passingWords(pageWordsSchema, PAGE_WORD_KEYS, raw)).toEqual({ yes: "Fine" });
    for (const nothing of [undefined, null, "Yes", ["Yes"]]) {
      expect(passingWords(pageWordsSchema, PAGE_WORD_KEYS, nothing)).toEqual({});
    }
  });
});

describe("pageWordsInputSchema", () => {
  it("reads the editor's JSON", () => {
    expect(pageWordsInputSchema.parse(JSON.stringify({ yes: "Spinning it" }))).toEqual({
      yes: "Spinning it",
    });
  });

  it("refuses text that is not JSON, and JSON of another shape", () => {
    expect(pageWordsInputSchema.safeParse("{").success).toBe(false);
    expect(pageWordsInputSchema.safeParse(JSON.stringify(["Yes"])).success).toBe(false);
  });

  it("leaves the words as they are when the form does not send them", () => {
    expect(pageWordsInputSchema.parse(undefined)).toBeUndefined();
  });
});

describe("wordErrorsOf", () => {
  it("names each field that does not pass, with the same rules as the server", () => {
    expect(wordErrorsOf({ yes: "Fine", no: "<i>No</i>", question: "a".repeat(81) })).toEqual({
      no: "invalidCharacters",
      question: "tooLong",
    });
    expect(wordErrorsOf({ yes: "Fine" })).toEqual({});
  });
});

describe("shownWordsOf", () => {
  it("shows the artist's words only while the plan includes them", () => {
    const words = { yes: "Spinning it" };
    expect(shownWordsOf(words, true)).toEqual(words);
    expect(shownWordsOf(words, false)).toEqual({});
  });
});

describe("isEmptyPageWords", () => {
  it("is empty with no words", () => {
    expect(isEmptyPageWords({})).toBe(true);
    expect(isEmptyPageWords({ comment: "Notes" })).toBe(false);
  });
});

describe("benefitsUsedBy", () => {
  it("always needs the own look, the style and the words only when they are used", () => {
    expect(benefitsUsedBy(plain, {})).toEqual(["ownLook"]);
    expect(benefitsUsedBy({ font: "serif", backdrop: "plain" }, {})).toEqual([
      "ownLook",
      "pageStyle",
    ]);
    expect(benefitsUsedBy({ font: "pixel", backdrop: "artwork" }, { yes: "Yes!" })).toEqual([
      "ownLook",
      "pageStyle",
      "pageWords",
    ]);
    expect(benefitsUsedBy(plain, { no: "Pass" })).toEqual(["ownLook", "pageWords"]);
  });
});
