"use client";

import { useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { FormField, SelectField } from "@/components/form-field";
import { PixelIcon } from "@/components/pixel/icons";
import { Button } from "@/components/ui/button";
import {
  CHOICE_MAX,
  MAX_CHOICES,
  MAX_PAGE_QUESTIONS,
  MIN_CHOICES,
  QUESTION_KINDS,
  QUESTION_TEXT_MAX,
  type PageQuestion,
  type QuestionKind,
} from "@/server/domain/page-questions";
import type { PageVersionErrors } from "@/server/domain/page-versions";

/** A question while it is typed. Its answers are kept when another kind is tried. */
export interface DraftQuestion {
  kind: QuestionKind;
  text: string;
  choices: readonly string[];
}

const NO_CHOICES: readonly string[] = Array.from({ length: MIN_CHOICES }, () => "");

export const draftQuestion = (kind: QuestionKind, text = ""): DraftQuestion => ({
  kind,
  text,
  choices: NO_CHOICES,
});
export const draftQuestionOf = (question: PageQuestion): DraftQuestion => ({
  ...draftQuestion(question.kind, question.text),
  ...(question.kind === "choose_one" ? { choices: question.choices } : {}),
});
/** As it is checked and saved. Only a question with answers to choose from has any. */
export const questionInput = ({ kind, text, choices }: DraftQuestion): PageQuestion =>
  kind === "choose_one" ? { kind, text, choices: [...choices] } : { kind, text };

const replaceAt = <T,>(all: readonly T[], at: number, next: T) =>
  all.map((item, index) => (index === at ? next : item));
const removeAt = <T,>(all: readonly T[], at: number) => all.filter((_, index) => index !== at);

/**
 * What a page version asks: LinkTrack's own "Will you play it?", and up to
 * three questions of the artist. Give it the page as its key, so that a box
 * takes the focus only when it was just added.
 */
export function QuestionsEditor({
  asksWillPlay,
  questions,
  errors,
  disabled,
  onChange,
}: {
  asksWillPlay: boolean;
  questions: readonly DraftQuestion[];
  errors: PageVersionErrors;
  disabled: boolean;
  onChange: (next: { asksWillPlay?: boolean; questions?: DraftQuestion[] }) => void;
}) {
  const t = useTranslations("look.versions.questions");
  const group = useRef<HTMLFieldSetElement>(null);
  const [added, setAdded] = useState(false);
  return (
    <fieldset
      ref={group}
      tabIndex={-1}
      disabled={disabled}
      aria-describedby="version-questions-hint"
      className="flex min-w-0 flex-col gap-4 outline-none"
    >
      <legend className="mb-1 font-pixel text-xl">{t("heading")}</legend>
      <p id="version-questions-hint" className="text-sm text-muted-foreground">
        {t("hint", { max: MAX_PAGE_QUESTIONS })}
      </p>
      <div className="flex flex-col gap-1">
        <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm font-medium">
          <input
            type="checkbox"
            checked={asksWillPlay}
            aria-describedby="version-will-play-hint"
            onChange={(event) => onChange({ asksWillPlay: event.currentTarget.checked })}
            className="size-5 shrink-0 accent-primary-ink"
          />
          {t("willPlay")}
        </label>
        <p id="version-will-play-hint" className="text-xs text-muted-foreground">
          {t("willPlayHint")}
        </p>
      </div>
      {questions.map((question, index) => (
        <QuestionBox
          // The boxes have no names of their own; everything in them is in the draft.
          key={index}
          index={index}
          question={question}
          errors={errors}
          autoFocus={added}
          onChange={(next) => onChange({ questions: replaceAt(questions, index, next) })}
          onRemove={() => {
            onChange({ questions: removeAt(questions, index) });
            // The button that was pressed goes away with its question.
            group.current?.focus();
          }}
        />
      ))}
      {questions.length < MAX_PAGE_QUESTIONS ? (
        <Button
          type="button"
          variant="outline"
          className="min-h-11 self-start"
          onClick={() => {
            setAdded(true);
            onChange({ questions: [...questions, draftQuestion("yes_maybe_no")] });
          }}
        >
          {t("add")}
        </Button>
      ) : null}
      <p className="text-xs text-muted-foreground">{t("kept")}</p>
    </fieldset>
  );
}

function QuestionBox({
  index,
  question,
  errors,
  autoFocus,
  onChange,
  onRemove,
}: {
  index: number;
  question: DraftQuestion;
  errors: PageVersionErrors;
  autoFocus: boolean;
  onChange: (next: DraftQuestion) => void;
  onRemove: () => void;
}) {
  const t = useTranslations("look.versions.questions");
  const tErrors = useTranslations("look.versions.errors");
  const box = useRef<HTMLFieldSetElement>(null);
  const [added, setAdded] = useState(false);
  const { kind, text, choices } = question;
  const id = `version-question-${index}`;
  const errorText = (field: string, empty: "question" | "choice" | "choiceOrRemove") => {
    const error = errors[`questions.${index}.${field}`];
    if (!error) return undefined;
    return error === "required" ? t(`errors.${empty}`) : tErrors(error);
  };
  return (
    <fieldset
      ref={box}
      tabIndex={-1}
      className="grid min-w-0 gap-4 pixel-box border p-4 outline-none"
    >
      {/* Inside the frame: a legend would sit on its border. */}
      <legend className="sr-only">{t("legend", { number: index + 1 })}</legend>
      <p aria-hidden className="font-pixel text-base">
        {t("legend", { number: index + 1 })}
      </p>
      <FormField
        id={`${id}-text`}
        label={t("text")}
        hint={t("limit", { max: QUESTION_TEXT_MAX })}
        value={text}
        maxLength={QUESTION_TEXT_MAX}
        error={errorText("text", "question")}
        autoComplete="off"
        autoFocus={autoFocus}
        onChange={(event) => onChange({ ...question, text: event.currentTarget.value })}
      />
      <SelectField
        id={`${id}-kind`}
        label={t("kind")}
        hint={t(`kindHints.${kind}`, { min: MIN_CHOICES, max: MAX_CHOICES })}
        value={kind}
        options={QUESTION_KINDS.map((value) => ({ value, label: t(`kinds.${value}`) }))}
        onChange={(event) => {
          setAdded(false);
          const next = QUESTION_KINDS.find((own) => own === event.currentTarget.value);
          if (next) onChange({ ...question, kind: next });
        }}
      />
      {kind === "choose_one" ? (
        <div className="flex min-w-0 flex-col gap-4">
          {choices.map((choice, place) => (
            <div key={place} className="flex min-w-0 items-start gap-2">
              <div className="min-w-0 flex-1">
                <FormField
                  id={`${id}-choice-${place}`}
                  label={t("choice", { number: place + 1 })}
                  value={choice}
                  maxLength={CHOICE_MAX}
                  error={errorText(
                    `choices.${place}`,
                    choices.length > MIN_CHOICES ? "choiceOrRemove" : "choice",
                  )}
                  autoComplete="off"
                  autoFocus={added}
                  onChange={(event) =>
                    onChange({
                      ...question,
                      choices: replaceAt(choices, place, event.currentTarget.value),
                    })
                  }
                />
              </div>
              {choices.length > MIN_CHOICES ? (
                <Button
                  type="button"
                  variant="ghost"
                  aria-label={t("removeChoice", { number: place + 1 })}
                  className="mt-4 size-11 shrink-0 p-0"
                  onClick={() => {
                    onChange({ ...question, choices: removeAt(choices, place) });
                    box.current?.focus();
                  }}
                >
                  <PixelIcon name="close" className="size-4" />
                </Button>
              ) : null}
            </div>
          ))}
          {choices.length < MAX_CHOICES ? (
            <Button
              type="button"
              variant="outline"
              className="min-h-11 self-start"
              onClick={() => {
                setAdded(true);
                onChange({ ...question, choices: [...choices, ""] });
              }}
            >
              {t("addChoice")}
            </Button>
          ) : null}
        </div>
      ) : null}
      <Button
        type="button"
        variant="ghost"
        className="min-h-11 justify-self-start"
        onClick={onRemove}
      >
        {t("remove")}
      </Button>
    </fieldset>
  );
}
