"use client";

import { useTranslations } from "next-intl";
import { FormField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import type messages from "@/i18n/messages/en.json";
import { moreFromMeLimits } from "@/server/domain/more-from-me";
import { questionLimits, type OwnQuestion } from "@/server/domain/own-questions";

type ExtrasErrorKey = keyof (typeof messages)["look"]["extrasErrors"];

/** Field path ("questions.0.text") → error code, from the same rules the server uses. */
export type ExtrasErrors = Record<string, string>;

export interface DraftMoreFromMe {
  pressKit: string;
  released: { title: string; url: string }[];
}

function useExtrasError(errors: ExtrasErrors) {
  const t = useTranslations("look.extrasErrors");
  return (path: string): string | undefined => {
    const code = errors[path];
    if (code === undefined) return undefined;
    return t(t.has(code as ExtrasErrorKey) ? (code as ExtrasErrorKey) : "invalid");
  };
}

/** Up to three questions of the artist's own, as short text or as 2–4 buttons. */
export function QuestionsEditor({
  questions,
  onChange,
  errors,
  disabled,
}: {
  questions: OwnQuestion[];
  onChange: (questions: OwnQuestion[]) => void;
  errors: ExtrasErrors;
  disabled: boolean;
}) {
  const t = useTranslations("look.questions");
  const errorOf = useExtrasError(errors);
  const change = (index: number, question: OwnQuestion) =>
    onChange(questions.map((old, at) => (at === index ? question : old)));
  const add = () =>
    onChange([...questions, { id: crypto.randomUUID(), kind: "text", text: "" }]);

  return (
    <fieldset disabled={disabled} className="flex min-w-0 flex-col gap-4">
      <legend className="mb-1 font-pixel text-xl">{t("heading")}</legend>
      <p className="text-sm text-muted-foreground">{t("hint")}</p>
      {questions.map((question, index) => {
        const path = `questions.${index}`;
        const number = index + 1;
        return (
          <div
            key={question.id}
            role="group"
            aria-label={t("label", { number })}
            className="flex min-w-0 flex-col gap-3 pixel-box border p-4"
          >
            <FormField
              id={`question-${index}-text`}
              label={t("text", { number })}
              value={question.text}
              maxLength={questionLimits.questionMax}
              error={errorOf(`${path}.text`)}
              autoComplete="off"
              onChange={(event) => change(index, { ...question, text: event.currentTarget.value })}
            />
            <div className="flex flex-col gap-2">
              <Label htmlFor={`question-${index}-kind`}>{t("kind")}</Label>
              <NativeSelect
                id={`question-${index}-kind`}
                value={question.kind}
                onChange={(event) =>
                  change(
                    index,
                    event.currentTarget.value === "choice"
                      ? { id: question.id, kind: "choice", text: question.text, choices: ["", ""] }
                      : { id: question.id, kind: "text", text: question.text },
                  )
                }
              >
                <NativeSelectOption value="text">{t("kinds.text")}</NativeSelectOption>
                <NativeSelectOption value="choice">{t("kinds.choice")}</NativeSelectOption>
              </NativeSelect>
            </div>
            {question.kind === "choice" ? (
              <ChoicesEditor
                index={index}
                choices={question.choices}
                onChange={(choices) => change(index, { ...question, choices })}
                errorOf={(at) => errorOf(at === null ? `${path}.choices` : `${path}.choices.${at}`)}
              />
            ) : null}
            <Button
              type="button"
              variant="ghost"
              className="self-start"
              onClick={() => onChange(questions.filter((_, at) => at !== index))}
            >
              {t("remove", { number })}
            </Button>
          </div>
        );
      })}
      {questions.length < questionLimits.questions ? (
        <Button type="button" variant="outline" className="self-start" onClick={add}>
          {t("add")}
        </Button>
      ) : (
        <p className="text-sm text-muted-foreground">{t("full")}</p>
      )}
    </fieldset>
  );
}

function ChoicesEditor({
  index,
  choices,
  onChange,
  errorOf,
}: {
  index: number;
  choices: string[];
  onChange: (choices: string[]) => void;
  /** null: the list as a whole. */
  errorOf: (at: number | null) => string | undefined;
}) {
  const t = useTranslations("look.questions");
  const listError = errorOf(null);
  return (
    <div className="flex flex-col gap-3">
      {choices.map((choice, at) => (
        <div key={at} className="flex items-end gap-2">
          <div className="min-w-0 flex-1">
            <FormField
              id={`question-${index}-choice-${at}`}
              label={t("choice", { number: at + 1 })}
              value={choice}
              maxLength={questionLimits.choiceMax}
              error={errorOf(at)}
              autoComplete="off"
              onChange={(event) =>
                onChange(
                  choices.map((old, position) =>
                    position === at ? event.currentTarget.value : old,
                  ),
                )
              }
            />
          </div>
          {choices.length > questionLimits.choicesMin ? (
            <Button
              type="button"
              variant="ghost"
              aria-label={t("removeChoice", { number: at + 1 })}
              onClick={() => onChange(choices.filter((_, position) => position !== at))}
            >
              ×
            </Button>
          ) : null}
        </div>
      ))}
      {listError ? <p className="text-xs text-destructive">{listError}</p> : null}
      {choices.length < questionLimits.choicesMax ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="self-start"
          onClick={() => onChange([...choices, ""])}
        >
          {t("addChoice")}
        </Button>
      ) : null}
    </div>
  );
}

/** A press kit and up to three released tracks, as plain links. */
export function MoreFromMeEditor({
  value,
  onChange,
  errors,
  disabled,
}: {
  value: DraftMoreFromMe;
  onChange: (value: DraftMoreFromMe) => void;
  errors: ExtrasErrors;
  disabled: boolean;
}) {
  const t = useTranslations("look.more");
  const errorOf = useExtrasError(errors);
  const changeRow = (at: number, row: { title: string; url: string }) =>
    onChange({
      ...value,
      released: value.released.map((old, position) => (position === at ? row : old)),
    });
  return (
    <fieldset disabled={disabled} className="flex min-w-0 flex-col gap-4">
      <legend className="mb-1 font-pixel text-xl">{t("heading")}</legend>
      <p className="text-sm text-muted-foreground">{t("hint")}</p>
      <FormField
        id="more-press-kit"
        label={t("pressKit")}
        hint={t("pressKitHint")}
        type="url"
        inputMode="url"
        placeholder="https://"
        value={value.pressKit}
        maxLength={moreFromMeLimits.urlMax}
        error={errorOf("moreFromMe.pressKit")}
        autoComplete="off"
        onChange={(event) => onChange({ ...value, pressKit: event.currentTarget.value })}
      />
      {value.released.map((row, at) => {
        const number = at + 1;
        return (
          <div
            key={at}
            role="group"
            aria-label={t("released", { number })}
            className="flex min-w-0 flex-col gap-3 pixel-box border p-4"
          >
            <FormField
              id={`released-${at}-title`}
              label={t("title", { number })}
              value={row.title}
              maxLength={moreFromMeLimits.titleMax}
              error={errorOf(`moreFromMe.released.${at}.title`)}
              autoComplete="off"
              onChange={(event) => changeRow(at, { ...row, title: event.currentTarget.value })}
            />
            <FormField
              id={`released-${at}-url`}
              label={t("url", { number })}
              type="url"
              inputMode="url"
              placeholder="https://"
              value={row.url}
              maxLength={moreFromMeLimits.urlMax}
              error={errorOf(`moreFromMe.released.${at}.url`)}
              autoComplete="off"
              onChange={(event) => changeRow(at, { ...row, url: event.currentTarget.value })}
            />
            <Button
              type="button"
              variant="ghost"
              className="self-start"
              onClick={() =>
                onChange({
                  ...value,
                  released: value.released.filter((_, position) => position !== at),
                })
              }
            >
              {t("remove", { number })}
            </Button>
          </div>
        );
      })}
      {value.released.length < moreFromMeLimits.released ? (
        <Button
          type="button"
          variant="outline"
          className="self-start"
          onClick={() =>
            onChange({ ...value, released: [...value.released, { title: "", url: "" }] })
          }
        >
          {t("add")}
        </Button>
      ) : null}
    </fieldset>
  );
}
