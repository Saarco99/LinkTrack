"use server";

import { refresh } from "next/cache";
import { headers } from "next/headers";
import type { FeedbackFormState } from "@/components/listen/feedback-form";
import type { OwnQuestionsState } from "@/components/listen/own-questions-form";
import type { WillPlayState } from "@/components/listen/will-play";
import { fieldErrorsOf, readForm } from "@/lib/form";
import {
  FEEDBACK_FIELDS,
  feedbackInputSchema,
  WILL_PLAY_ANSWERS,
  type WillPlay,
} from "@/server/domain/listening/feedback";
import { submitFeedback, submitWillPlay } from "@/server/services/listening";
import { submitAnswers } from "@/server/services/page-extras";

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
  if (typeof token !== "string") {
    return { status: "error", values, fieldErrors: {}, formError: "unavailable" };
  }
  const parsed = feedbackInputSchema.safeParse(input);
  if (!parsed.success) {
    const formIssue = parsed.error.issues.find((issue) => issue.path.length === 0);
    return {
      status: "error",
      values,
      fieldErrors: fieldErrorsOf(parsed.error),
      formError: formIssue?.message,
    };
  }
  const sid = formData.get("sid");
  const result = await submitFeedback({
    token,
    feedback: parsed.data,
    signedSessionId: typeof sid === "string" ? sid : null,
    headers: await headers(),
  });
  if (!result.ok) return { status: "error", values, fieldErrors: {}, formError: result.error };
  // Feedback can unlock the download, so the page renders again.
  refresh();
  return { status: "saved", values };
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
  const sid = formData.get("sid");
  const trackId = formData.get("trackId");
  const result = await submitWillPlay({
    token,
    willPlay: answer,
    trackId: typeof trackId === "string" ? trackId : null,
    signedSessionId: typeof sid === "string" ? sid : null,
    headers: await headers(),
  });
  if (!result.ok) return { status: "error", answer: previous.answer, error: result.error };
  return { status: "saved", answer };
}

/**
 * Answers to the artist's own questions. Like the feedback: no login, the
 * token is the credential, and the service checks it, the plan and every
 * answer against the questions the page asks now. Answers are never logged.
 */
export async function submitAnswersAction(
  token: string,
  _previous: OwnQuestionsState,
  formData: FormData,
): Promise<OwnQuestionsState> {
  const values: Record<string, string> = {};
  for (const [name, value] of formData) {
    if (name.startsWith("answer-") && typeof value === "string") values[name] = value;
  }
  if (typeof token !== "string") {
    return { status: "error", values, fieldErrors: {}, formError: "unavailable" };
  }
  const result = await submitAnswers({ token, form: values, headers: await headers() });
  if (result.ok) return { status: "saved", values };
  if (result.error !== "invalid") {
    return { status: "error", values, fieldErrors: {}, formError: result.error };
  }
  const fieldErrors: Record<string, string> = {};
  let formError: string | undefined;
  for (const issue of result.issues) {
    const [field] = issue.path;
    if (typeof field === "string") fieldErrors[field] ??= issue.message;
    else formError ??= issue.message;
  }
  return { status: "error", values, fieldErrors, formError };
}
