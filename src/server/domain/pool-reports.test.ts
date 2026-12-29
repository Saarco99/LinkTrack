import { describe, expect, it } from "vitest";
import { REPORT_WORDS_MAX, adminReasonSchema, reportSchema } from "./pool-reports";

const problems = (input: unknown) =>
  reportSchema.safeParse(input).error?.issues.map((issue) => [issue.path[0], issue.message]) ?? [];

describe("reportSchema", () => {
  it("needs a reason from the list", () => {
    expect(problems({})).toEqual([["reason", "required"]]);
    expect(problems({ reason: "boring" })).toEqual([["reason", "required"]]);
    expect(problems({ reason: "not_theirs" })).toEqual([]);
  });

  it("needs words only for something else", () => {
    expect(problems({ reason: "other" })).toEqual([["words", "required"]]);
    expect(problems({ reason: "other", words: "Wrong song" })).toEqual([]);
    expect(problems({ reason: "illegal", words: "x".repeat(REPORT_WORDS_MAX + 1) })).toEqual([
      ["words", "tooLong"],
    ]);
  });
});

it("asks an admin for a reason the person can read", () => {
  expect(adminReasonSchema.safeParse({}).success).toBe(false);
  expect(adminReasonSchema.safeParse({ reason: "no" }).success).toBe(false);
  expect(adminReasonSchema.safeParse({ reason: "The label owns this." }).success).toBe(true);
});
