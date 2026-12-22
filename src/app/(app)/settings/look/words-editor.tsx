"use client";

import { useTranslations } from "next-intl";
import { FormField } from "@/components/form-field";
import { pageWordLimits, type PageWordError, type PageWordKey } from "@/server/domain/page-words";

/** What the artist is typing, word by word; an empty box keeps the page's own text. */
export type DraftWords = Record<PageWordKey, string>;

const GROUPS: readonly (readonly PageWordKey[])[] = [
  ["question", "yes", "maybe", "no"],
  ["feedbackHeading", "rating", "preferredVersion", "comment"],
];

/** The page's own words, shown as each box's placeholder. */
export function useDefaultWords(): Record<PageWordKey, string> {
  const t = useTranslations("listen");
  return {
    question: t("willPlay.question"),
    yes: t("willPlay.answers.yes"),
    maybe: t("willPlay.answers.maybe"),
    no: t("willPlay.answers.no"),
    feedbackHeading: t("feedback.heading"),
    rating: t("feedback.rating"),
    preferredVersion: t("feedback.preferredVersion"),
    comment: t("feedback.comment"),
  };
}

/** The question, its buttons, the feedback heading and its labels, in the artist's words. */
export function WordsEditor({
  value,
  onChange,
  errors,
  disabled,
}: {
  value: DraftWords;
  onChange: (value: DraftWords) => void;
  errors: Partial<Record<PageWordKey, PageWordError>>;
  disabled: boolean;
}) {
  const t = useTranslations("look.words");
  const defaults = useDefaultWords();
  return (
    <fieldset disabled={disabled} className="flex min-w-0 flex-col gap-4">
      <legend className="mb-1 font-pixel text-xl">{t("heading")}</legend>
      <p className="text-sm text-muted-foreground">{t("hint")}</p>
      {GROUPS.map((keys) => (
        <div key={keys[0]} className="grid min-w-0 gap-4 pixel-box border p-4 sm:grid-cols-2">
          {keys.map((key) => {
            const error = errors[key];
            return (
              <div key={key} className={key === "question" ? "min-w-0 sm:col-span-2" : "min-w-0"}>
                <FormField
                  id={`words-${key}`}
                  label={t(`fields.${key}`)}
                  placeholder={defaults[key]}
                  value={value[key]}
                  maxLength={pageWordLimits[key]}
                  hint={t("limit", { max: pageWordLimits[key] })}
                  error={error ? t(`errors.${error}`) : undefined}
                  autoComplete="off"
                  onChange={(event) => onChange({ ...value, [key]: event.currentTarget.value })}
                />
              </div>
            );
          })}
        </div>
      ))}
    </fieldset>
  );
}
