"use client";

import { useServerAction } from "@/components/use-server-action";
import { useTranslations } from "next-intl";
import type { WillPlay } from "@/server/domain/listening/feedback";
import { AnswerButton } from "./answer-button";
import { useListenVisit } from "./listen-visit";
import { ANSWER_SEPARATOR, questionField } from "./question-fields";

/** A question of the artist that is answered with a button. */
export interface ButtonQuestion {
  text: string;
  /** The three answers have words of their own; the artist writes the others. */
  yesMaybeNo: boolean;
  buttons: readonly string[];
  /** What this person answered before. */
  answer: string | null;
}

export type OwnQuestionsState =
  | { status: "idle" }
  | { status: "saved"; question: string }
  | { status: "error"; question: string; error: "unavailable" | "preview" }
  /** The artist changed the questions: what is on the page now is new to this person. */
  | { status: "changed" };

export const idleOwnQuestions: OwnQuestionsState = { status: "idle" };

/**
 * The artist's own questions with buttons, each answered in one tap like
 * "Will you play it?". One state for all of them, so a notice stays when the
 * question it was about is gone.
 */
export function OwnQuestions({
  action,
  questions,
  disabled,
}: {
  action: (state: OwnQuestionsState, formData: FormData) => Promise<OwnQuestionsState>;
  questions: readonly ButtonQuestion[];
  /** The artist is previewing the page. */
  disabled: boolean;
}) {
  const t = useTranslations("listen.ownQuestions");
  const tAnswers = useTranslations("ownAnswers.answers");
  const visit = useListenVisit();
  const [state, formAction, pending, notReached] = useServerAction(action, idleOwnQuestions);
  const changed = state.status === "changed";
  if (questions.length === 0 && !changed) return null;
  return (
    <form action={formAction} className="flex min-w-0 flex-col gap-6">
      <input type="hidden" name="sid" value={visit} />
      {changed ? (
        <p role="alert" className="text-sm text-destructive">
          {t("errors.changed")}
        </p>
      ) : null}
      {questions.map(({ text, yesMaybeNo, buttons, answer }, index) => {
        const about = "question" in state && state.question === text ? state : null;
        return (
          <fieldset key={text} disabled={disabled || pending} className="min-w-0">
            <legend className="mb-3 font-pixel text-lg wrap-anywhere">{text}</legend>
            <input type="hidden" name={questionField(index)} value={text} />
            <div className="flex flex-wrap gap-2">
              {buttons.map((button) => (
                <AnswerButton
                  key={button}
                  name="answer"
                  value={`${index}${ANSWER_SEPARATOR}${button}`}
                  label={yesMaybeNo ? tAnswers(button as WillPlay) : button}
                  chosen={answer === button}
                  good={yesMaybeNo && button === "yes"}
                  disabled={disabled || pending}
                />
              ))}
            </div>
            <p role="status" className="mt-3 text-sm text-muted-foreground empty:hidden">
              {about?.status === "saved" && !notReached ? t("saved") : null}
              {about?.status === "error" ? (
                <span className="text-destructive">{t(`errors.${about.error}`)}</span>
              ) : null}
            </p>
          </fieldset>
        );
      })}
    </form>
  );
}
