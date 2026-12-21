import { describe, expect, it } from "vitest";
import {
  benefitsUsedBy,
  EMPTY_EXTRAS,
  extrasInputSchema,
  shownExtrasOf,
  type SavedExtras,
} from "./page-extras";

const QUESTION_ID = "0f8fad5b-d9cb-469f-a165-70867728950e";

const extras: SavedExtras = {
  questions: [{ id: QUESTION_ID, kind: "text", text: "Which show?" }],
  moreFromMe: { pressKit: "https://example.com/press", released: [] },
};

describe("extrasInputSchema", () => {
  it("reads the editor's JSON", () => {
    expect(extrasInputSchema.parse(JSON.stringify(extras))).toEqual(extras);
  });

  it("refuses text that is not JSON, and JSON of another shape", () => {
    expect(extrasInputSchema.safeParse("{").success).toBe(false);
    expect(extrasInputSchema.safeParse("[]").success).toBe(false);
    expect(
      extrasInputSchema.safeParse(JSON.stringify({ ...extras, questions: "Which show?" })).success,
    ).toBe(false);
  });

  it("is empty when the form leaves it out", () => {
    expect(extrasInputSchema.parse(undefined)).toEqual(EMPTY_EXTRAS);
  });
});

describe("shownExtrasOf", () => {
  it("shows each extra only while the plan includes it", () => {
    expect(shownExtrasOf(extras, { ownQuestions: true, moreFromMe: true })).toEqual(extras);
    expect(shownExtrasOf(extras, { ownQuestions: false, moreFromMe: true })).toEqual({
      ...extras,
      questions: [],
    });
    expect(shownExtrasOf(extras, { ownQuestions: true, moreFromMe: false })).toEqual({
      ...extras,
      moreFromMe: { pressKit: null, released: [] },
    });
  });
});

describe("benefitsUsedBy", () => {
  it("always needs the own look, and each extra only when it is used", () => {
    const plain = { font: "pixel", backdrop: "plain" } as const;
    expect(benefitsUsedBy(plain, EMPTY_EXTRAS)).toEqual(["ownLook"]);
    expect(benefitsUsedBy({ font: "serif", backdrop: "plain" }, EMPTY_EXTRAS)).toEqual([
      "ownLook",
      "pageStyle",
    ]);
    expect(benefitsUsedBy({ font: "pixel", backdrop: "artwork" }, extras)).toEqual([
      "ownLook",
      "pageStyle",
      "ownQuestions",
      "moreFromMe",
    ]);
  });
});
