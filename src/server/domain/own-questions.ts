import { z } from "zod";

/*
 * Questions of the artist's own, shown under the usual feedback on their
 * listening pages. Part of a paid plan (`ownQuestions` in plans.ts). The
 * usual questions ("Will you play it?", rating, version, comment, credit) stay
 * as they are for everyone, and an answer here never counts as one of them.
 * An answer keeps a copy of its question, so editing a question later does
 * not change what older answers say they answered.
 */

export const QUESTION_KINDS = ["text", "choice"] as const;
export type QuestionKind = (typeof QUESTION_KINDS)[number];

export const questionLimits = {
  questions: 3,
  questionMax: 200,
  choicesMin: 2,
  choicesMax: 4,
  choiceMax: 40,
  answerMax: 300,
} as const;

export type OwnQuestion =
  | { id: string; kind: "text"; text: string }
  | { id: string; kind: "choice"; text: string; choices: string[] };

const questionText = z
  .string()
  .trim()
  .min(1, { error: "required" })
  .max(questionLimits.questionMax, { error: "tooLong" });

const choiceLabel = z
  .string()
  .trim()
  .min(1, { error: "required" })
  .max(questionLimits.choiceMax, { error: "tooLong" });

const questionSchema = z.discriminatedUnion("kind", [
  z.object({ id: z.uuid(), kind: z.literal("text"), text: questionText }),
  z.object({
    id: z.uuid(),
    kind: z.literal("choice"),
    text: questionText,
    choices: z
      .array(choiceLabel)
      .min(questionLimits.choicesMin, { error: "choicesNeeded" })
      .max(questionLimits.choicesMax, { error: "tooMany" })
      .superRefine((choices, ctx) => {
        const seen = new Set<string>();
        choices.forEach((choice, index) => {
          const key = choice.toLocaleLowerCase();
          if (seen.has(key)) {
            ctx.addIssue({ code: "custom", path: [index], message: "duplicateChoice" });
          }
          seen.add(key);
        });
      }),
  }),
]);

export const ownQuestionsSchema = z
  .array(questionSchema)
  .max(questionLimits.questions, { error: "tooMany" })
  .refine(
    (questions) => new Set(questions.map((question) => question.id)).size === questions.length,
  );

/** The form field of a question's answer on the listening page. */
export const answerField = (questionId: string) => `answer-${questionId}`;

export interface GivenAnswer {
  questionId: string;
  answer: string;
}

/** Issue with an empty path: the whole form, not one question. */
export const EMPTY_ANSWERS = "emptyAnswers";

/**
 * The recipient's answers to the questions the page asks now. Fields for
 * other questions are ignored, and a button's label must be one of the
 * artist's: an answer is never anything the artist did not offer.
 */
export function answersInputSchemaFor(questions: readonly OwnQuestion[]) {
  return z.record(z.string(), z.unknown()).transform((form, ctx): GivenAnswer[] => {
    const answers: GivenAnswer[] = [];
    let refused = false;
    for (const question of questions) {
      const field = answerField(question.id);
      const raw = form[field];
      if (typeof raw !== "string") continue;
      const answer = raw.trim();
      if (answer === "") continue;
      if (question.kind === "text" && answer.length > questionLimits.answerMax) {
        ctx.addIssue({ code: "custom", path: [field], message: "tooLong", input: raw });
        refused = true;
      } else if (question.kind === "choice" && !question.choices.includes(answer)) {
        ctx.addIssue({ code: "custom", path: [field], message: "invalidChoice", input: raw });
        refused = true;
      } else {
        answers.push({ questionId: question.id, answer });
      }
    }
    if (!refused && answers.length === 0) {
      ctx.addIssue({ code: "custom", path: [], message: EMPTY_ANSWERS, input: form });
    }
    return answers;
  });
}

export interface AnswerSnapshot extends GivenAnswer {
  questionText: string;
  kind: QuestionKind;
  /** Where the question stood on the page, so reports keep the artist's order. */
  position: number;
}

/** Each answer with a copy of its question as the page asked it. */
export function snapshotAnswers(
  questions: readonly OwnQuestion[],
  answers: readonly GivenAnswer[],
): AnswerSnapshot[] {
  return answers.flatMap((given) => {
    const position = questions.findIndex((candidate) => candidate.id === given.questionId);
    const question = questions[position];
    return question
      ? [{ ...given, questionText: question.text, kind: question.kind, position }]
      : [];
  });
}

/** The form's values from earlier answers that still fit the questions asked now. */
export function initialAnswers(
  questions: readonly OwnQuestion[],
  saved: readonly GivenAnswer[],
): Record<string, string> {
  const values: Record<string, string> = {};
  for (const question of questions) {
    const earlier = saved.find((answer) => answer.questionId === question.id);
    if (!earlier) continue;
    if (question.kind === "choice" && !question.choices.includes(earlier.answer)) continue;
    values[answerField(question.id)] = earlier.answer;
  }
  return values;
}

export interface AnswerColumn {
  questionId: string;
  questionText: string;
}

/**
 * One column per question as it was asked: a question the artist reworded
 * gets a second column, so no answer is shown under words it did not answer.
 */
export function answerColumns(answers: readonly AnswerColumn[]): AnswerColumn[] {
  const columns: AnswerColumn[] = [];
  for (const { questionId, questionText } of answers) {
    const known = columns.some(
      (column) => column.questionId === questionId && column.questionText === questionText,
    );
    if (!known) columns.push({ questionId, questionText });
  }
  return columns;
}
