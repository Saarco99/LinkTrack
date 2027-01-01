"use server";

import { refresh } from "next/cache";
import { headers } from "next/headers";
import type { FeedbackFormState } from "@/components/listen/feedback-form";
import type { OwnQuestionsState } from "@/components/listen/own-questions";
import {
  ANSWER_SEPARATOR,
  questionField,
  writtenFields,
} from "@/components/listen/question-fields";
import type { WillPlayState } from "@/components/listen/will-play";
import { fieldErrorsOf, readForm } from "@/lib/form";
import {
  FEEDBACK_FIELDS,
  WILL_PLAY_ANSWERS,
  type WillPlay,
} from "@/server/domain/listening/feedback";
import { feedbackInputSchema } from "@/server/domain/listening/feedback-input";
import { MAX_PAGE_QUESTIONS, type SentAnswer } from "@/server/domain/page-questions";
import { submitFeedback, submitOwnAnswer, submitWillPlay } from "@/server/services/listening";

const textOf = (value: FormDataEntryValue | null): string | null =>
  typeof value === "string" ? value : null;

/** The written answers in the form, each with the question above its box. */
function readWritten(formData: FormData): SentAnswer[] {
  return Array.from({ length: MAX_PAGE_QUESTIONS }, (_, index) => {
    const fields = writtenFields(index);
    const question = textOf(formData.get(fields.question));
    const answer = textOf(formData.get(fields.answer));
    if (question === null || answer === null) return [];
    // A browser counts a line break as one character and sends two.
    return [{ question, answer: answer.replaceAll("\r\n", "\n") }];
  }).flat();
}

/**
 * The recipient's feedback. No login: the token is the credential, and
 * submitFeedback refuses closed links and the artist's own preview. The bound
 * token comes back from the browser, so it is checked like any input.
 */
export async function submitFeedbackAction(
  token: string,
  _previous: FeedbackFormState,
  formData: FormData,
): Promise<FeedbackFormState> {
  const { values, input } = readForm(formData, FEEDBACK_FIELDS);
  const written = readWritten(formData);
  if (typeof token !== "string") {
    return { status: "error", values, written, fieldErrors: {}, formError: "unavailable" };
  }
  const parsed = feedbackInputSchema.safeParse({
    ...input,
    ...(written.length > 0
      ? { ownAnswers: written.map((own) => ({ ...own, answer: own.answer.trim() })) }
      : {}),
  });
  if (!parsed.success) {
    const formIssue = parsed.error.issues.find((issue) => issue.path.length === 0);
    return {
      status: "error",
      values,
      written,
      fieldErrors: fieldErrorsOf(parsed.error),
      formError: formIssue?.message,
    };
  }
  const result = await submitFeedback({
    token,
    feedback: parsed.data,
    shownQuestion: textOf(formData.get("question")),
    signedSessionId: textOf(formData.get("sid")),
    headers: await headers(),
  });
  if (!result.ok) {
    // The page shows the question as it is now, with what was typed under it.
    if (result.error === "questionChanged") refresh();
    return { status: "error", values, written, fieldErrors: {}, formError: result.error };
  }
  // Feedback can unlock the download, so the page renders again.
  refresh();
  return { status: "saved", values, written };
}

function isWillPlay(value: FormDataEntryValue | null): value is WillPlay {
  return typeof value === "string" && (WILL_PLAY_ANSWERS as readonly string[]).includes(value);
}

/** The one-tap "Will you play it?" answer. */
export async function submitWillPlayAction(
  token: string,
  previous: WillPlayState,
  formData: FormData,
): Promise<WillPlayState> {
  const answer = formData.get("willPlay");
  if (typeof token !== "string" || !isWillPlay(answer)) {
    return { status: "error", answer: previous.answer, error: "unavailable" };
  }
  const result = await submitWillPlay({
    token,
    willPlay: answer,
    trackId: textOf(formData.get("trackId")),
    signedSessionId: textOf(formData.get("sid")),
    headers: await headers(),
  });
  if (!result.ok) return { status: "error", answer: previous.answer, error: result.error };
  // What the page shows only to somebody who answered.
  refresh();
  return { status: "saved", answer };
}

/** A press on a button of one of the artist's own questions. */
export async function submitOwnAnswerAction(
  token: string,
  _previous: OwnQuestionsState,
  formData: FormData,
): Promise<OwnQuestionsState> {
  const pressed = textOf(formData.get("answer")) ?? "";
  const at = pressed.indexOf(ANSWER_SEPARATOR);
  const question = textOf(formData.get(questionField(Number(pressed.slice(0, at))))) ?? "";
  if (typeof token !== "string") return { status: "error", question, error: "unavailable" };
  const result = await submitOwnAnswer({
    token,
    sent: { question, answer: pressed.slice(at + 1) },
    signedSessionId: textOf(formData.get("sid")),
    headers: await headers(),
  });
  if (!result.ok && result.error !== "questionChanged") {
    return { status: "error", question, error: result.error };
  }
  // The page shows the answer or the new questions; an answer can also unlock the download.
  refresh();
  return result.ok ? { status: "saved", question } : { status: "changed" };
}
