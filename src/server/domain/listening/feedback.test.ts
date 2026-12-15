import { describe, expect, it } from "vitest";
import { EMPTY_FEEDBACK, feedbackInputSchema } from "./feedback";

function issues(input: Record<string, string>) {
  const result = feedbackInputSchema.safeParse(input);
  return result.success
    ? []
    : result.error.issues.map((issue) => [issue.path.join("."), issue.message]);
}

describe("feedbackInputSchema", () => {
  it("reads a full answer", () => {
    expect(
      feedbackInputSchema.parse({
        rating: "4",
        willPlay: "maybe",
        preferredVersion: "Extended Mix",
        comment: "Big drop.\nWould play it at peak time.",
        publicCredit: "on",
        creditName: "DJ Example",
      }),
    ).toEqual({
      rating: 4,
      willPlay: "maybe",
      preferredVersion: "Extended Mix",
      comment: "Big drop.\nWould play it at peak time.",
      publicCredit: true,
      creditName: "DJ Example",
    });
  });

  it("accepts a single answer and treats a missing checkbox as no consent", () => {
    expect(feedbackInputSchema.parse({ willPlay: "yes" })).toEqual({
      willPlay: "yes",
      publicCredit: false,
    });
  });

  it("refuses an empty form", () => {
    expect(issues({})).toEqual([["", EMPTY_FEEDBACK]]);
    expect(issues({ publicCredit: "on", creditName: "DJ Example" })).toEqual([
      ["", EMPTY_FEEDBACK],
    ]);
  });

  it("checks ratings, answers and lengths", () => {
    expect(issues({ rating: "6" })).toEqual([["rating", "invalidChoice"]]);
    expect(issues({ rating: "4.5" })).toEqual([["rating", "invalidChoice"]]);
    expect(issues({ willPlay: "definitely" })).toEqual([["willPlay", "invalidChoice"]]);
    expect(issues({ comment: "x".repeat(2001) })).toEqual([["comment", "tooLong"]]);
    expect(issues({ comment: "x".repeat(2000) })).toEqual([]);
    expect(issues({ rating: "5", preferredVersion: "x".repeat(101) })).toEqual([
      ["preferredVersion", "tooLong"],
    ]);
  });

  it("needs a name to credit when the recipient agrees to be credited", () => {
    expect(issues({ rating: "5", publicCredit: "on" })).toEqual([
      ["creditName", "creditNameRequired"],
    ]);
  });

  it("drops the credit name without consent", () => {
    expect(feedbackInputSchema.parse({ rating: "5", creditName: "DJ Example" })).toEqual({
      rating: 5,
      publicCredit: false,
      creditName: undefined,
    });
  });
});
