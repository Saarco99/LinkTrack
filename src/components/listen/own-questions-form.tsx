"use client";

import { useTranslations } from "next-intl";
import { useActionState } from "react";
import { FormField } from "@/components/form-field";
import { FormError } from "@/components/form-error";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import type messages from "@/i18n/messages/en.json";
import type { FormValues } from "@/lib/form";
import { answerField, questionLimits, type OwnQuestion } from "@/server/domain/own-questions";

type AnswerErrorKey = keyof (typeof messages)["listen"]["ownQuestions"]["errors"];

export type OwnQuestionsState =
  | { status: "idle" }
  /** Carries what was saved, so the form shows it again after React resets it. */
  | { status: "saved"; values: FormValues }
  | {
      status: "error";
      values: FormValues;
      fieldErrors: Record<string, string>;
      formError?: string;
    };

export const idleOwnQuestionsState: OwnQuestionsState = { status: "idle" };

/**
 * The artist's own questions, under the usual feedback and apart from it: its
 * own button, its own answers. No hooks but translations and the form's own
 * state, so the look editor's preview can show it too.
 */
export function OwnQuestionsForm({
  questions,
  action,
  initial,
  disabled,
}: {
  questions: readonly OwnQuestion[];
  action: (state: OwnQuestionsState, formData: FormData) => Promise<OwnQuestionsState>;
  /** Earlier answers that still fit the questions, as form values. */
  initial: FormValues;
  /** The artist is previewing the page. */
  disabled: boolean;
}) {
  const t = useTranslations("listen.ownQuestions");
  const [state, formAction, pending] = useActionState(action, idleOwnQuestionsState);
  const values = state.status === "idle" ? initial : state.values;
  const fieldErrors = state.status === "error" ? state.fieldErrors : {};
  const errorText = (code: string | undefined) =>
    code === undefined
      ? undefined
      : t(
          `errors.${t.has(`errors.${code as AnswerErrorKey}`) ? (code as AnswerErrorKey) : "failed"}`,
        );
  const formError = errorText(state.status === "error" ? state.formError : undefined) ?? null;
  const answered = Object.keys(initial).length > 0 || state.status === "saved";

  return (
    <form action={formAction} className="flex flex-col gap-6" noValidate>
      <fieldset disabled={disabled || pending} className="flex min-w-0 flex-col gap-6">
        {questions.map((question, index) => {
          const name = answerField(question.id);
          const error = errorText(fieldErrors[name]);
          if (question.kind === "text") {
            return (
              <FormField
                key={question.id}
                id={name}
                label={question.text}
                hint={t("textHint", { max: questionLimits.answerMax })}
                error={error}
                defaultValue={values[name] ?? ""}
                maxLength={questionLimits.answerMax}
                autoComplete="off"
              />
            );
          }
          const errorId = `${name}-error`;
          return (
            <fieldset
              key={question.id}
              className="flex min-w-0 flex-col gap-2"
              aria-describedby={error ? errorId : undefined}
            >
              <legend className="mb-2 text-sm font-medium break-words">{question.text}</legend>
              <div className="flex flex-wrap gap-2">
                {question.choices.map((choice, choiceIndex) => {
                  const id = `own-${index}-${choiceIndex}`;
                  return (
                    <div key={choice} className="flex min-w-0 items-center">
                      <input
                        id={id}
                        type="radio"
                        name={name}
                        value={choice}
                        defaultChecked={values[name] === choice}
                        className="peer sr-only"
                      />
                      <Label
                        htmlFor={id}
                        className="min-w-11 cursor-pointer justify-center pixel-box border px-3 py-2 text-sm break-words peer-checked:border-primary-ink peer-checked:bg-primary peer-checked:text-primary-foreground peer-focus-visible:ring-3 peer-focus-visible:ring-ring/50"
                      >
                        {choice}
                      </Label>
                    </div>
                  );
                })}
              </div>
              {error ? (
                <p id={errorId} className="text-xs text-destructive">
                  {error}
                </p>
              ) : null}
            </fieldset>
          );
        })}
      </fieldset>
      <FormError message={formError} />
      <div className="flex flex-wrap items-center gap-4">
        <Button type="submit" disabled={disabled || pending}>
          {pending ? t("pending") : answered ? t("update") : t("submit")}
        </Button>
        <p role="status" className="text-sm text-muted-foreground">
          {state.status === "saved" ? t("saved") : null}
        </p>
      </div>
    </form>
  );
}
