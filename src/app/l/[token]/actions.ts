"use server";

import { refresh } from "next/cache";
import { headers } from "next/headers";
import type { FeedbackFormState } from "@/components/listen/feedback-form";
import type { WillPlayState } from "@/components/listen/will-play";
import { fieldErrorsOf, readForm } from "@/lib/form";
import {
  FEEDBACK_FIELDS,
  feedbackInputSchema,
  WILL_PLAY_ANSWERS,
  type WillPlay,
} from "@/server/domain/listening/feedback";
import { submitFeedback, submitWillPlay } from "@/server/services/listening";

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
  const question = formData.get("question");
  const result = await submitFeedback({
    token,
    feedback: parsed.data,
    shownQuestion: typeof question === "string" ? question : null,
    signedSessionId: typeof sid === "string" ? sid : null,
    headers: await headers(),
  });
  if (!result.ok) {
    // The page shows the question as it is now, with what was typed under it.
    if (result.error === "questionChanged") refresh();
    return { status: "error", values, fieldErrors: {}, formError: result.error };
  }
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
