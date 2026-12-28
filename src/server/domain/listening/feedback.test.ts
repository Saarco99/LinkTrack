import { describe, expect, it } from "vitest";
import {
  answeredQuestion,
  askedQuestion,
  EMPTY_FEEDBACK,
  questionToShow,
  SHORT_ANSWER_MAX,
} from "./feedback";
import { feedbackInputSchema } from "./feedback-input";

function issues(input: Record<string, unknown>) {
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

  it("counts an answer to an own question, but not an empty box", () => {
    const answer = (text: string) => ({ ownAnswers: [{ question: "Sign it?", answer: text }] });
    expect(issues(answer("Yes"))).toEqual([]);
    expect(issues(answer(""))).toEqual([["", EMPTY_FEEDBACK]]);
    expect(issues(answer("x".repeat(SHORT_ANSWER_MAX)))).toEqual([]);
    expect(issues(answer("x".repeat(SHORT_ANSWER_MAX + 1)))).toEqual([
      ["ownAnswers.0.answer", "tooLong"],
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

describe("the question above the comment box", () => {
  const signed = { comment: "Yes", commentQuestion: "Sign it?" };
  const old = { comment: "Yes", commentQuestion: null };
  const none = { comment: null, commentQuestion: null };

  it("is the page's own, and the old one while a comment that answered it is there", () => {
    for (const saved of [null, none, old])
      expect(askedQuestion(saved, "Remix it?")).toBe("Remix it?");
    expect(askedQuestion(signed, "Remix it?")).toBe("Sign it?");
  });

  it("is saved with the comment when the page still asks it", () => {
    const now = { current: "Remix it?", shown: "Remix it?" };
    expect(answeredQuestion("Sure", null, now)).toBe("Remix it?");
    expect(answeredQuestion("Sure", none, now)).toBe("Remix it?");
    expect(answeredQuestion(null, signed, now)).toBeNull();
    // A saved comment is changed under the question it answered.
    expect(answeredQuestion("Yes!", signed, { ...now, shown: "Sign it?" })).toBe("Sign it?");
  });

  it("is refused when the page asks something else by now", () => {
    expect(answeredQuestion("Yes", null, { current: "Remix it?", shown: "Sign it?" })).toBe(false);
    expect(answeredQuestion("Yes", signed, { current: "Remix it?", shown: "Remix it?" })).toBe(
      false,
    );
  });

  it("stays unknown for older feedback sent again as it was, and without the shown one", () => {
    const now = { current: "Remix it?", shown: "Remix it?" };
    expect(answeredQuestion("Yes", old, now)).toBeNull();
    expect(answeredQuestion("Yes, please", old, now)).toBe("Remix it?");
    expect(answeredQuestion("Yes", null, { current: "Remix it?", shown: null })).toBeNull();
  });

  it("is shown only when it says more than usual", () => {
    expect(questionToShow("Sign it?", "Comment")).toBe("Sign it?");
    expect(questionToShow("Comment", "Comment")).toBeNull();
    expect(questionToShow(null, "Comment")).toBeNull();
  });
});
