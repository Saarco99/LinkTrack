"use server";

import { headers } from "next/headers";
import type { FeedbackFormState } from "@/components/listen/feedback-form";
import { fieldErrorsOf, readForm } from "@/lib/form";
import { FEEDBACK_FIELDS, feedbackInputSchema } from "@/server/domain/listening/feedback";
import { submitFeedback } from "@/server/services/listening";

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
  return { status: "saved", values };
}
