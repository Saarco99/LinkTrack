import { describe, expect, it } from "vitest";
import {
  answerColumns,
  answerField,
  answersInputSchemaFor,
  initialAnswers,
  ownQuestionsSchema,
  questionLimits,
  snapshotAnswers,
  type OwnQuestion,
} from "./own-questions";

const ID = {
  one: "0f8fad5b-d9cb-469f-a165-70867728950e",
  two: "7c9e6679-7425-40de-944b-e07fc1f90ae7",
  three: "16fd2706-8baf-433b-82eb-8c7fada847da",
  four: "a3bb189e-8bf9-3888-9912-ace4e6543002",
};

const text = (id: string, question: string): OwnQuestion => ({ id, kind: "text", text: question });
const choice = (id: string, question: string, choices: string[]): OwnQuestion => ({
  id,
  kind: "choice",
  text: question,
  choices,
});

describe("ownQuestionsSchema", () => {
  it("takes up to three questions, as short text or as 2–4 buttons", () => {
    const questions = [
      text(ID.one, "Which radio show would you play it on?"),
      choice(ID.two, "Which mix?", ["Club", "Radio"]),
      choice(ID.three, "When?", ["Peak time", "Warm-up", "Closing", "Never"]),
    ];
    expect(ownQuestionsSchema.parse(questions)).toEqual(questions);
  });

  it("trims what the artist typed", () => {
    expect(
      ownQuestionsSchema.parse([choice(ID.one, "  Which mix? ", [" Club ", "Radio  "])]),
    ).toEqual([choice(ID.one, "Which mix?", ["Club", "Radio"])]);
  });

  it("refuses a fourth question, an empty one and a long one", () => {
    expect(
      ownQuestionsSchema.safeParse([
        text(ID.one, "a"),
        text(ID.two, "b"),
        text(ID.three, "c"),
        text(ID.four, "d"),
      ]).success,
    ).toBe(false);
    expect(ownQuestionsSchema.safeParse([text(ID.one, "   ")]).success).toBe(false);
    expect(
      ownQuestionsSchema.safeParse([text(ID.one, "x".repeat(questionLimits.questionMax + 1))])
        .success,
    ).toBe(false);
  });

  it("asks for 2 to 4 different, short buttons", () => {
    const tries = [
      ["Club"],
      ["A", "B", "C", "D", "E"],
      ["Club", "club"],
      ["Club", ""],
      ["Club", "x".repeat(questionLimits.choiceMax + 1)],
    ];
    for (const choices of tries) {
      expect(
        ownQuestionsSchema.safeParse([choice(ID.one, "Q?", choices)]).success,
        choices.join(),
      ).toBe(false);
    }
  });

  it("refuses the same question twice and an id that is not one", () => {
    expect(ownQuestionsSchema.safeParse([text(ID.one, "a"), text(ID.one, "b")]).success).toBe(
      false,
    );
    expect(ownQuestionsSchema.safeParse([text("1", "a")]).success).toBe(false);
  });
});

describe("answersInputSchemaFor", () => {
  const questions = [
    text(ID.one, "Which radio show?"),
    choice(ID.two, "Which mix?", ["Club", "Radio"]),
  ];
  const parse = (form: Record<string, string>) => answersInputSchemaFor(questions).safeParse(form);

  it("reads one field per question and leaves out blank ones", () => {
    const parsed = parse({ [answerField(ID.one)]: "  Late Night Drive  ", sid: "x" });
    expect(parsed.success && parsed.data).toEqual([
      { questionId: ID.one, answer: "Late Night Drive" },
    ]);
  });

  it("takes a button only when it is one of the artist's", () => {
    expect(parse({ [answerField(ID.two)]: "Club" }).success).toBe(true);
    const forged = parse({ [answerField(ID.two)]: "Dub" });
    expect(forged.success).toBe(false);
    expect(forged.error?.issues[0]?.path).toEqual([answerField(ID.two)]);
  });

  it("keeps a short answer short", () => {
    const max = "x".repeat(questionLimits.answerMax);
    expect(parse({ [answerField(ID.one)]: max }).success).toBe(true);
    expect(parse({ [answerField(ID.one)]: `${max}x` }).success).toBe(false);
  });

  it("asks for at least one answer", () => {
    const parsed = parse({ [answerField(ID.one)]: "  " });
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues[0]?.message).toBe("emptyAnswers");
  });

  it("ignores answers to questions the page no longer asks", () => {
    const parsed = parse({ [answerField(ID.three)]: "old", [answerField(ID.two)]: "Radio" });
    expect(parsed.success && parsed.data).toEqual([{ questionId: ID.two, answer: "Radio" }]);
  });
});

describe("snapshotAnswers", () => {
  it("keeps a copy of each question as it was asked", () => {
    const questions = [choice(ID.two, "Which mix?", ["Club", "Radio"])];
    expect(snapshotAnswers(questions, [{ questionId: ID.two, answer: "Club" }])).toEqual([
      {
        questionId: ID.two,
        questionText: "Which mix?",
        kind: "choice",
        answer: "Club",
        position: 0,
      },
    ]);
  });

  it("remembers where each question stood, so answers keep the artist's order", () => {
    const questions = [
      text(ID.one, "Which show?"),
      choice(ID.two, "Which mix?", ["Club", "Radio"]),
    ];
    const answers = [
      { questionId: ID.two, answer: "Radio" },
      { questionId: ID.one, answer: "Late Night Drive" },
    ];
    expect(snapshotAnswers(questions, answers).map(({ position }) => position)).toEqual([1, 0]);
  });

  it("drops an answer whose question is gone", () => {
    expect(snapshotAnswers([], [{ questionId: ID.two, answer: "Club" }])).toEqual([]);
  });
});

describe("initialAnswers", () => {
  it("fills in what the recipient answered before, while it still fits the question", () => {
    const questions = [text(ID.one, "Show?"), choice(ID.two, "Mix?", ["Club", "Radio"])];
    expect(
      initialAnswers(questions, [
        { questionId: ID.one, answer: "Late Night" },
        { questionId: ID.two, answer: "Dub" },
        { questionId: ID.three, answer: "Gone" },
      ]),
    ).toEqual({ [answerField(ID.one)]: "Late Night" });
  });
});

describe("answerColumns", () => {
  it("gives each question its own column, and an edited one a new column", () => {
    const answers = [
      { questionId: ID.one, questionText: "Show?" },
      { questionId: ID.two, questionText: "Mix?" },
      { questionId: ID.one, questionText: "Show?" },
      { questionId: ID.one, questionText: "Which show?" },
    ];
    expect(answerColumns(answers)).toEqual([
      { questionId: ID.one, questionText: "Show?" },
      { questionId: ID.two, questionText: "Mix?" },
      { questionId: ID.one, questionText: "Which show?" },
    ]);
  });
});
