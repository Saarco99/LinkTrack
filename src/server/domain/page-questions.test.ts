import { describe, expect, it } from "vitest";
import {
  buttonQuestionsOf,
  CHOICE_MAX,
  countAnswers,
  MAX_CHOICES,
  MAX_PAGE_QUESTIONS,
  pageQuestionsSchema,
  passingQuestions,
  pressedAnswer,
  QUESTION_TEXT_MAX,
  sameQuestions,
  savedAnswer,
  writtenAnswers,
  type OwnAnswer,
  type PageQuestion,
} from "./page-questions";

const SIGN: PageQuestion = { kind: "yes_maybe_no", text: "Would you like to sign it?" };
const WHEN: PageQuestion = { kind: "choose_one", text: "When?", choices: ["Soon", "Next year"] };
const CHANGE: PageQuestion = { kind: "short_text", text: "What would you change?" };

const issues = (questions: unknown) => {
  const parsed = pageQuestionsSchema.safeParse(questions);
  return parsed.success
    ? []
    : parsed.error.issues.map(({ path, message }) => [path.join("."), message]);
};

describe("the questions of a page version", () => {
  it("are of three kinds, up to three, or none", () => {
    expect(pageQuestionsSchema.parse([SIGN, WHEN, CHANGE])).toEqual([SIGN, WHEN, CHANGE]);
    expect(pageQuestionsSchema.parse([])).toEqual([]);
    const many = Array.from({ length: MAX_PAGE_QUESTIONS + 1 }, (_, index) => ({
      ...SIGN,
      text: `Question ${index}`,
    }));
    expect(issues(many)).toHaveLength(1);
    expect(issues([{ kind: "stars", text: "How good?" }])).toHaveLength(1);
    // Answers belong only to a question people choose from.
    expect(issues([{ ...SIGN, choices: ["Yes", "No"] }])).toHaveLength(1);
  });

  it("are plain text on one line, each within its length", () => {
    expect(pageQuestionsSchema.parse([{ ...SIGN, text: "  Sign it?  " }])).toEqual([
      { ...SIGN, text: "Sign it?" },
    ]);
    expect(issues([{ ...SIGN, text: "a".repeat(QUESTION_TEXT_MAX) }])).toEqual([]);
    expect(issues([{ ...SIGN, text: "a".repeat(QUESTION_TEXT_MAX + 1) }])).toEqual([
      ["0.text", "tooLong"],
    ]);
    expect(issues([{ ...SIGN, text: " " }])).toEqual([["0.text", "required"]]);
    for (const text of ["<b>Sign it?</b>", "Sign\nit?", "\u200b"]) {
      expect(issues([{ ...SIGN, text }]), JSON.stringify(text)).toHaveLength(1);
    }
  });

  it("have two to five different answers to choose from", () => {
    const choose = (...choices: string[]) => [{ ...WHEN, choices }];
    expect(issues(choose("Soon"))).toHaveLength(1);
    expect(issues(choose(...Array.from({ length: MAX_CHOICES }, (_, at) => `${at}`)))).toEqual([]);
    expect(
      issues(choose(...Array.from({ length: MAX_CHOICES + 1 }, (_, at) => `${at}`))),
    ).toHaveLength(1);
    expect(issues(choose("Soon", ""))).toEqual([["0.choices.1", "required"]]);
    expect(issues(choose("Soon", "a".repeat(CHOICE_MAX + 1)))).toEqual([
      ["0.choices.1", "tooLong"],
    ]);
    expect(issues(choose("Soon", "soon"))).toEqual([["0.choices.1", "repeated"]]);
  });

  it("are never the same question twice, because the text is what an answer belongs to", () => {
    expect(issues([SIGN, { ...CHANGE, text: "would you like to sign it?" }])).toEqual([
      ["1.text", "repeated"],
    ]);
  });

  it("leave out what does not pass while somebody is typing", () => {
    const typing = { ...SIGN, text: "" };
    expect(passingQuestions([typing, WHEN, { ...WHEN, choices: ["One"] }, SIGN, SIGN])).toEqual([
      WHEN,
      SIGN,
    ]);
    expect(passingQuestions("nonsense")).toEqual([]);
  });

  it("are the same only with the same kind, text, answers and order", () => {
    expect(sameQuestions([SIGN, WHEN], [{ ...SIGN }, { ...WHEN }])).toBe(true);
    expect(sameQuestions([SIGN, WHEN], [WHEN, SIGN])).toBe(false);
    expect(sameQuestions([SIGN], [{ ...SIGN, kind: "short_text" }])).toBe(false);
    expect(sameQuestions([WHEN], [{ ...WHEN, choices: ["Soon", "Never"] }])).toBe(false);
    expect(sameQuestions([SIGN], [])).toBe(false);
  });
});

describe("a press on a button", () => {
  const page = [SIGN, WHEN, CHANGE];

  it("is saved with the page's own kind and text", () => {
    expect(pressedAnswer(page, { question: SIGN.text, answer: "maybe" })).toEqual({
      kind: "yes_maybe_no",
      question: SIGN.text,
      answer: "maybe",
    });
    expect(pressedAnswer(page, { question: "When?", answer: "Next year" })).toMatchObject({
      kind: "choose_one",
      answer: "Next year",
    });
  });

  it("is nothing when the page does not ask that with that button", () => {
    for (const sent of [
      { question: "Will you play it?", answer: "yes" },
      { question: SIGN.text, answer: "Soon" },
      { question: "When?", answer: "Never" },
      { question: CHANGE.text, answer: "yes" },
    ]) {
      expect(pressedAnswer(page, sent), JSON.stringify(sent)).toBeNull();
    }
  });
});

describe("written answers", () => {
  const own = (question: string, answer: string): OwnAnswer => ({
    kind: "short_text",
    question,
    answer,
  });

  it("are saved, and an emptied box clears the earlier one", () => {
    expect(writtenAnswers([CHANGE], [{ question: CHANGE.text, answer: "Louder" }], [])).toEqual({
      write: [own(CHANGE.text, "Louder")],
      clear: [],
    });
    expect(writtenAnswers([CHANGE], [{ question: CHANGE.text, answer: "" }], [])).toEqual({
      write: [],
      clear: [CHANGE.text],
    });
  });

  it("count once for a question that is sent twice, with the last answer", () => {
    const twice = ["Louder", "Quieter"].map((answer) => ({ question: CHANGE.text, answer }));
    expect(writtenAnswers([CHANGE], twice, [])).toEqual({
      write: [own(CHANGE.text, "Quieter")],
      clear: [],
    });
  });

  it("stop the form when the page no longer asks that, unless nothing new was written", () => {
    const gone = { question: "Where?", answer: "Berlin" };
    expect(writtenAnswers([CHANGE], [gone], [])).toBeNull();
    // A question that has buttons by now is another question too.
    expect(writtenAnswers([SIGN], [{ question: SIGN.text, answer: "Sure" }], [])).toBeNull();
    const nothing = { write: [], clear: [] };
    expect(writtenAnswers([CHANGE], [{ ...gone, answer: "" }], [])).toEqual(nothing);
    expect(writtenAnswers([CHANGE], [gone], [own("Where?", "Berlin")])).toEqual(nothing);
  });
});

describe("what somebody answered before", () => {
  const saved: OwnAnswer[] = [
    { kind: "yes_maybe_no", question: SIGN.text, answer: "no" },
    { kind: "choose_one", question: "When?", answer: "Soon" },
  ];

  it("shows under the same words and kind only", () => {
    expect(savedAnswer(SIGN, saved)).toBe("no");
    expect(savedAnswer({ ...SIGN, text: "Want to sign it?" }, saved)).toBeNull();
    expect(savedAnswer({ kind: "short_text", text: SIGN.text }, saved)).toBeNull();
    // Their button is gone, so none is pressed.
    expect(
      savedAnswer({ kind: "choose_one", text: "When?", choices: ["Never", "Later"] }, saved),
    ).toBeNull();
  });

  it("goes to the page without the written questions", () => {
    expect(buttonQuestionsOf([CHANGE, SIGN, WHEN], saved)).toEqual([
      { text: SIGN.text, yesMaybeNo: true, buttons: ["yes", "maybe", "no"], answer: "no" },
      { text: "When?", yesMaybeNo: false, buttons: ["Soon", "Next year"], answer: "Soon" },
    ]);
  });
});

describe("countAnswers", () => {
  const says = (question: string, answer: string, kind: OwnAnswer["kind"] = "yes_maybe_no") => ({
    kind,
    question,
    answer,
  });

  it("counts each question by itself, by the words people read", () => {
    expect(
      countAnswers([
        [says("Sign it?", "yes"), says("When?", "Later", "choose_one")],
        [says("Sign it?", "no"), says("When?", "Soon", "choose_one")],
        [says("Want to sign it?", "yes"), says("When?", "Soon", "choose_one")],
        [],
      ]),
    ).toEqual([
      {
        kind: "choose_one",
        question: "When?",
        total: 3,
        answers: [
          { answer: "Soon", count: 2 },
          { answer: "Later", count: 1 },
        ],
      },
      {
        kind: "yes_maybe_no",
        question: "Sign it?",
        total: 2,
        answers: [
          { answer: "yes", count: 1 },
          { answer: "maybe", count: 0 },
          { answer: "no", count: 1 },
        ],
      },
      expect.objectContaining({ question: "Want to sign it?", total: 1 }),
    ]);
  });

  it("does not count written answers", () => {
    expect(countAnswers([[says("What would you change?", "Louder", "short_text")]])).toEqual([]);
  });
});
