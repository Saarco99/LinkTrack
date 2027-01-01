"use client";

import { useServerAction } from "@/components/use-server-action";
import { useTranslations } from "next-intl";
import { useState, type ReactNode } from "react";
import { FormField, SelectField, TextareaField } from "@/components/form-field";
import { FormError } from "@/components/form-error";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { useErrorText } from "@/components/use-error-text";
import { useFirstError } from "@/components/use-first-error";
import type messages from "@/i18n/messages/en.json";
import type { FormValues } from "@/lib/form";
import { SHORT_ANSWER_MAX } from "@/server/domain/listening/feedback";
import type { SentAnswer } from "@/server/domain/page-questions";
import { useListenVisit } from "./listen-visit";
import { usePageWord } from "./page-words";
import { writtenFields } from "./question-fields";

type FeedbackErrorKey = keyof (typeof messages)["listen"]["feedback"]["errors"];

/** A question of the artist that is answered in writing. */
export interface WrittenQuestion {
  text: string;
  /** What this person wrote before. */
  answer: string | null;
}

export type FeedbackFormState =
  | { status: "idle" }
  /** Carries what was saved, so the form shows it again after React resets it. */
  | { status: "saved"; values: FormValues; written: readonly SentAnswer[] }
  | {
      status: "error";
      values: FormValues;
      written: readonly SentAnswer[];
      fieldErrors: Record<string, string>;
      formError?: string;
    };

export const idleFeedbackState: FeedbackFormState = { status: "idle" };

const RATINGS = ["1", "2", "3", "4", "5"] as const;

function ChoiceGroup({
  legend,
  error,
  errorId,
  children,
}: {
  legend: string;
  error?: string;
  errorId: string;
  children: ReactNode;
}) {
  return (
    <fieldset className="flex flex-col gap-2" aria-describedby={error ? errorId : undefined}>
      <legend className="mb-2 text-sm font-medium">{legend}</legend>
      <div className="flex flex-wrap gap-2">{children}</div>
      {error ? (
        <p id={errorId} className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}

function Choice({
  name,
  value,
  label,
  checked,
  ariaLabel,
}: {
  name: string;
  value: string;
  label: string;
  checked: boolean;
  ariaLabel?: string;
}) {
  const id = `${name}-${value}`;
  return (
    <div className="flex items-center">
      <input
        id={id}
        type="radio"
        name={name}
        value={value}
        defaultChecked={checked}
        aria-label={ariaLabel}
        className="peer sr-only"
      />
      <Label
        htmlFor={id}
        className="min-w-11 cursor-pointer pointer-coarse:min-h-11 justify-center pixel-box border px-3 py-2 text-sm peer-checked:border-primary-ink peer-checked:bg-primary peer-checked:text-primary-foreground peer-focus-visible:ring-3 peer-focus-visible:ring-ring/50"
      >
        {label}
      </Label>
    </div>
  );
}

interface Asked {
  comment: string;
  written: readonly WrittenQuestion[];
}

const sameAsked = (one: Asked, other: Asked) =>
  one.comment === other.comment &&
  one.written.length === other.written.length &&
  one.written.every(({ text }, index) => text === other.written[index]?.text);

/**
 * What the form asks. The page can come back with other questions while
 * somebody is typing, for example after a press under the player. The form
 * then keeps what they are answering until they send it, so no words end up
 * under a question they never read; the server says when it has changed.
 */
function useAsked(now: Asked, state: FeedbackFormState) {
  const [kept, setKept] = useState(now);
  const [follows, setFollows] = useState(true);
  const [settled, setSettled] = useState(state);
  const changed = state.status === "error" && state.formError === "questionChanged";
  if (state !== settled) {
    setSettled(state);
    if (state.status === "saved" || changed) setFollows(true);
  }
  const same = sameAsked(now, kept);
  if (follows && !same) {
    setKept(now);
    // The words they typed are under the new questions now, and still not sent.
    if (changed) setFollows(false);
  }
  return { asked: same ? now : kept, keep: () => setFollows(false) };
}

export function FeedbackForm({
  action,
  initial,
  commentQuestion,
  questions: questionsNow = [],
  disabled,
  tracks = null,
}: {
  action: (state: FeedbackFormState, formData: FormData) => Promise<FeedbackFormState>;
  /** The feedback already saved for this link, as form values. */
  initial: FormValues | null;
  /** What the comment box asks. Left out in the artist's preview: the words being typed. */
  commentQuestion?: string;
  /** The artist's own questions that are answered in writing. */
  questions?: readonly WrittenQuestion[];
  /** The artist is previewing the page. */
  disabled: boolean;
  /** A release's tracks, to pick a favourite from; null for a single track. */
  tracks?: readonly { id: string; name: string }[] | null;
}) {
  const t = useTranslations("listen.feedback");
  const visit = useListenVisit();
  const word = usePageWord();
  const errorText = useErrorText();
  const [state, formAction, pending, notReached] = useServerAction(action, idleFeedbackState);
  const form = useFirstError(state);
  const { asked: shown, keep } = useAsked(
    { comment: commentQuestion ?? word("comment", t("comment")), written: questionsNow },
    state,
  );
  const { comment: question, written: questions } = shown;

  const values = state.status === "idle" ? (initial ?? {}) : state.values;
  const typed = state.status === "idle" ? [] : state.written;
  const [savedBefore] = useState(questionsNow);
  // Typed under a question that is gone: shown, so nobody's words are lost.
  const homeless =
    state.status === "error"
      ? typed.filter(
          ({ question: asked, answer }) =>
            answer.trim() !== "" &&
            !questions.some(({ text }) => text === asked) &&
            !savedBefore.some((own) => own.text === asked && own.answer === answer.trim()),
        )
      : [];
  const fieldErrors = state.status === "error" ? state.fieldErrors : {};
  const fieldError = (name: string) => {
    const code = fieldErrors[name];
    return code && t.has(`errors.${code as FeedbackErrorKey}`)
      ? t(`errors.${code as FeedbackErrorKey}`)
      : errorText(code);
  };
  const formErrorCode = state.status === "error" ? state.formError : undefined;
  const formError = formErrorCode
    ? t.has(`errors.${formErrorCode as FeedbackErrorKey}`)
      ? t(`errors.${formErrorCode as FeedbackErrorKey}`)
      : (errorText(formErrorCode) ?? null)
    : null;
  // An answer pressed under the player is saved without this form, so it is not "update" yet.
  const hasFeedback =
    state.status === "saved" ||
    Object.values(initial ?? {}).some((value) => value !== "") ||
    questions.some(({ answer }) => answer !== null);

  return (
    <form ref={form} action={formAction} onInput={keep} className="flex flex-col gap-6" noValidate>
      <input type="hidden" name="sid" value={visit} />
      <input type="hidden" name="question" value={question} />
      <fieldset disabled={disabled || pending} className="flex flex-col gap-6">
        <ChoiceGroup
          legend={word("rating", t("rating"))}
          error={fieldError("rating")}
          errorId="rating-error"
        >
          {RATINGS.map((value) => (
            <Choice
              key={value}
              name="rating"
              value={value}
              label={value}
              ariaLabel={t("ratingOption", { value })}
              checked={values.rating === value}
            />
          ))}
        </ChoiceGroup>
        {questions.map(({ text, answer }, index) => {
          const fields = writtenFields(index);
          const value = typed.find((own) => own.question === text)?.answer ?? answer ?? "";
          return (
            <div key={text} className="wrap-anywhere">
              <input type="hidden" name={fields.question} value={text} />
              <TextareaField
                id={fields.answer}
                label={text}
                hint={t("ownAnswerHint", { max: SHORT_ANSWER_MAX })}
                error={value.length > SHORT_ANSWER_MAX ? fieldError("ownAnswers") : undefined}
                defaultValue={value}
                maxLength={SHORT_ANSWER_MAX}
                rows={2}
              />
            </div>
          );
        })}
        {tracks ? (
          <SelectField
            // React keeps a select's first choice after a form reset, so a new one is drawn.
            key={values.favoriteTrack ?? ""}
            id="favoriteTrack"
            label={t("favoriteTrack")}
            hint={t("favoriteTrackHint")}
            error={fieldError("favoriteTrack")}
            defaultValue={values.favoriteTrack ?? ""}
            options={[
              { value: "", label: t("noFavorite") },
              ...tracks.map((track) => ({ value: track.id, label: track.name })),
            ]}
          />
        ) : (
          <FormField
            id="preferredVersion"
            label={word("preferredVersion", t("preferredVersion"))}
            hint={t("preferredVersionHint")}
            error={fieldError("preferredVersion")}
            defaultValue={values.preferredVersion ?? ""}
            maxLength={100}
            autoComplete="off"
          />
        )}
        <TextareaField
          id="comment"
          label={question}
          hint={t("commentHint")}
          error={fieldError("comment")}
          defaultValue={values.comment ?? ""}
          maxLength={2000}
          rows={5}
        />
        {/* A credit goes next to one track; feedback on a release is about all of
            them, so it is never credited and the page does not ask for consent. */}
        {tracks ? null : (
          <>
            <div className="flex flex-col gap-2">
              {/* Around the box, so the space beside it presses it too. */}
              <Label htmlFor="publicCredit" className="self-start">
                <input
                  id="publicCredit"
                  name="publicCredit"
                  type="checkbox"
                  defaultChecked={values.publicCredit === "on"}
                  aria-describedby="publicCredit-hint"
                  className="size-4 shrink-0 accent-primary-ink"
                />
                {t("publicCredit")}
              </Label>
              <p id="publicCredit-hint" className="text-xs text-muted-foreground">
                {t("publicCreditHint")}
              </p>
            </div>
            <FormField
              id="creditName"
              label={t("creditName")}
              hint={t("creditNameHint")}
              error={fieldError("creditName")}
              defaultValue={values.creditName ?? ""}
              maxLength={100}
              autoComplete="name"
            />
          </>
        )}
      </fieldset>
      <FormError message={formError} />
      {homeless.map(({ question: asked, answer }) => (
        <div key={asked} className="text-sm wrap-anywhere">
          <p>{t("notSent", { question: asked })}</p>
          <blockquote className="whitespace-pre-line text-muted-foreground">“{answer}”</blockquote>
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-4">
        <Button type="submit" disabled={disabled || pending}>
          {pending ? t("pending") : hasFeedback ? t("update") : t("submit")}
        </Button>
        <p role="status" className="text-sm text-muted-foreground">
          {state.status === "saved" && !notReached ? t("saved") : null}
        </p>
      </div>
    </form>
  );
}
