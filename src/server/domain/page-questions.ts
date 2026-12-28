import { z } from "zod";
import { WILL_PLAY_ANSWERS } from "./listening/feedback";
import { plainWord } from "./page-words";

/**
 * An artist's own questions on a page version (Pro and Max, issue #169). Their
 * answers are kept apart from "Will you play it?": nothing here ever counts as
 * "will play", adds to warmth, or is averaged.
 *
 * The text is what makes a question: an answer belongs to the words the person
 * read. A question that is reworded is a new one, which they have not answered,
 * and what they said to the old one stays as it is.
 */
export const QUESTION_KINDS = ["yes_maybe_no", "choose_one", "short_text"] as const;
export type QuestionKind = (typeof QUESTION_KINDS)[number];

export const MAX_PAGE_QUESTIONS = 3;
export const QUESTION_TEXT_MAX = 80;
export const MIN_CHOICES = 2;
export const MAX_CHOICES = 5;
/** Short enough for a button on a small phone. */
export const CHOICE_MAX = 40;

const required = (max: number) => plainWord(max).min(1, { message: "required" });
const same = (one: string, other: string) => one.toLowerCase() === other.toLowerCase();

/** Marks each text that was there before, so a count is never about two things. */
function refuseRepeats(texts: readonly string[], refuse: (index: number) => void) {
  texts.forEach((text, index) => {
    if (text !== "" && texts.slice(0, index).some((earlier) => same(earlier, text))) refuse(index);
  });
}

const text = required(QUESTION_TEXT_MAX);
const choices = z
  .array(required(CHOICE_MAX))
  .min(MIN_CHOICES)
  .max(MAX_CHOICES)
  .superRefine((all, ctx) =>
    refuseRepeats(all, (index) =>
      ctx.addIssue({ code: "custom", path: [index], message: "repeated" }),
    ),
  );

const pageQuestionSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("yes_maybe_no"), text }),
  z.strictObject({ kind: z.literal("choose_one"), text, choices }),
  z.strictObject({ kind: z.literal("short_text"), text }),
]);
export type PageQuestion = z.output<typeof pageQuestionSchema>;

export const pageQuestionsSchema = z
  .array(pageQuestionSchema)
  .max(MAX_PAGE_QUESTIONS)
  .superRefine((all, ctx) =>
    refuseRepeats(
      all.map((question) => question.text),
      (index) => ctx.addIssue({ code: "custom", path: [index, "text"], message: "repeated" }),
    ),
  );

/**
 * The questions that pass the rules, one by one: for the preview while
 * somebody is typing, and for stored ones.
 */
export function passingQuestions(raw: unknown): PageQuestion[] {
  const passing: PageQuestion[] = [];
  for (const item of Array.isArray(raw) ? raw : []) {
    const parsed = pageQuestionSchema.safeParse(item);
    if (!parsed.success || passing.some((earlier) => same(earlier.text, parsed.data.text)))
      continue;
    passing.push(parsed.data);
  }
  return passing.slice(0, MAX_PAGE_QUESTIONS);
}

const choicesOf = (question: PageQuestion): readonly string[] =>
  question.kind === "choose_one" ? question.choices : [];

export const sameQuestions = (
  one: readonly PageQuestion[],
  other: readonly PageQuestion[],
): boolean =>
  one.length === other.length &&
  one.every((question, index) => {
    const twin = other[index];
    return (
      twin?.kind === question.kind &&
      twin.text === question.text &&
      choicesOf(twin).join("\n") === choicesOf(question).join("\n")
    );
  });

/** What somebody answered, with the question as they read it. */
export interface OwnAnswer {
  kind: QuestionKind;
  question: string;
  /** `yes`, `maybe` or `no`; the text of the button they chose; or what they wrote. */
  answer: string;
}

/** What the browser sends: which question it showed, and the answer. Both are checked. */
export interface SentAnswer {
  question: string;
  answer: string;
}

/** The answers a question offers as buttons; none for a written one. */
export const buttonsOf = (question: PageQuestion): readonly string[] =>
  question.kind === "yes_maybe_no" ? WILL_PLAY_ANSWERS : choicesOf(question);

export const isWritten = (question: PageQuestion): boolean => question.kind === "short_text";

/**
 * A press on one of the buttons, as it is saved, or null when the page does
 * not ask that question with that button any more. Kind and text come from
 * the page the server knows.
 */
export function pressedAnswer(
  questions: readonly PageQuestion[],
  sent: SentAnswer,
): OwnAnswer | null {
  const question = questions.find(({ text: asked }) => asked === sent.question);
  const answer = question && buttonsOf(question).find((button) => button === sent.answer);
  return question && answer !== undefined
    ? { kind: question.kind, question: question.text, answer }
    : null;
}

/**
 * The written answers of one feedback form: what to save, and the questions
 * whose answer was cleared. Null when something was written under a question
 * the page does not ask any more, unless it is saved already. A question that
 * is sent twice counts once, with its last answer.
 */
export function writtenAnswers(
  questions: readonly PageQuestion[],
  sent: readonly SentAnswer[],
  saved: readonly OwnAnswer[],
): { write: OwnAnswer[]; clear: string[] } | null {
  const write: OwnAnswer[] = [];
  const clear: string[] = [];
  for (const [question, answer] of new Map(sent.map((own) => [own.question, own.answer]))) {
    if (questions.some((asked) => isWritten(asked) && asked.text === question)) {
      if (answer === "") clear.push(question);
      else write.push({ kind: "short_text", question, answer });
    } else if (
      answer !== "" &&
      answer !== savedAnswer({ kind: "short_text", text: question }, saved)
    ) {
      return null;
    }
  }
  return { write, clear };
}

/** What the person answered to this question before; null when nothing, or not one of its buttons now. */
export function savedAnswer(question: PageQuestion, saved: readonly OwnAnswer[]): string | null {
  const answer = saved.find((own) => own.kind === question.kind && own.question === question.text);
  if (!answer) return null;
  return isWritten(question) || buttonsOf(question).includes(answer.answer) ? answer.answer : null;
}

/** The questions with buttons, as the listening page draws them. */
export const buttonQuestionsOf = (
  questions: readonly PageQuestion[],
  saved: readonly OwnAnswer[],
) =>
  questions
    .filter((question) => !isWritten(question))
    .map((question) => ({
      text: question.text,
      yesMaybeNo: question.kind === "yes_maybe_no",
      buttons: buttonsOf(question),
      answer: savedAnswer(question, saved),
    }));

export interface AnswerCount {
  kind: QuestionKind;
  question: string;
  /** People who answered it. */
  total: number;
  answers: { answer: string; count: number }[];
}

/**
 * How often each answer was given, for the questions with buttons. One entry
 * per question as people read it: two questions are never added up, and
 * nothing is averaged. Yes, maybe and no all show, also when nobody said them.
 */
export function countAnswers(people: readonly (readonly OwnAnswer[])[]): AnswerCount[] {
  const counts = new Map<string, AnswerCount>();
  for (const { kind, question, answer } of people.flat()) {
    if (kind === "short_text") continue;
    const key = `${kind} ${question}`;
    const own = counts.get(key) ?? {
      kind,
      question,
      total: 0,
      answers:
        kind === "yes_maybe_no"
          ? WILL_PLAY_ANSWERS.map((each) => ({ answer: each, count: 0 }))
          : [],
    };
    counts.set(key, own);
    own.total += 1;
    const known = own.answers.find((each) => each.answer === answer);
    if (known) known.count += 1;
    else own.answers.push({ answer, count: 1 });
  }
  return [...counts.values()]
    .map((own) =>
      own.kind === "choose_one"
        ? { ...own, answers: own.answers.toSorted((a, b) => b.count - a.count) }
        : own,
    )
    .toSorted((a, b) => b.total - a.total || a.question.localeCompare(b.question));
}
