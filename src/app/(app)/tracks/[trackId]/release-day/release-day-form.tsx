"use client";

import { useTranslations } from "next-intl";
import { useActionState, useState } from "react";
import { FormError } from "@/components/form-error";
import { FormField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { useErrorText } from "@/components/use-error-text";
import { useFirstError } from "@/components/use-first-error";
import { idleFormState, type FormState } from "@/lib/form";
import { MAX_RELEASE_LINKS, RELEASE_LABEL_MAX, storeNameOf } from "@/server/domain/release-day";

export type ReleaseDayFormValues = Record<string, string>;

/**
 * Release day: the date (today by default) and up to four public links, in
 * the order of their buttons. A blank name is filled from the address.
 */
export function ReleaseDayForm({
  action,
  initial,
}: {
  action: (state: FormState, formData: FormData) => Promise<FormState>;
  initial: ReleaseDayFormValues;
}) {
  const t = useTranslations("tracks.releaseDay.form");
  const errorText = useErrorText();
  const [state, formAction, pending] = useActionState(action, idleFormState);
  const form = useFirstError(state);
  const value = (name: string) =>
    state.status === "error" ? (state.values[name] ?? "") : (initial[name] ?? "");
  const error = (name: string) =>
    state.status === "error" ? errorText(state.fieldErrors[name]) : undefined;

  return (
    <form ref={form} action={formAction} className="flex flex-col gap-6" noValidate>
      <FormError message={state.status === "error" ? (errorText(state.formError) ?? null) : null} />
      <FormField
        id="releaseDate"
        label={t("date")}
        hint={t("dateHint")}
        type="date"
        required
        defaultValue={value("releaseDate")}
        error={error("releaseDate")}
      />
      <fieldset className="flex flex-col gap-4">
        <legend className="font-pixel text-lg">{t("linksLegend")}</legend>
        <p className="text-sm text-muted-foreground">{t("linksHint")}</p>
        {Array.from({ length: MAX_RELEASE_LINKS }, (_, index) => (
          <LinkRow
            key={index}
            row={index + 1}
            url={value(`url${index + 1}`)}
            label={value(`label${index + 1}`)}
            urlError={error(`url${index + 1}`)}
            labelError={error(`label${index + 1}`)}
          />
        ))}
      </fieldset>
      <Button type="submit" pending={pending} className="self-start">
        {t(pending ? "saving" : "save")}
      </Button>
    </form>
  );
}

function LinkRow({
  row,
  url,
  label,
  urlError,
  labelError,
}: {
  row: number;
  url: string;
  label: string;
  urlError: string | undefined;
  labelError: string | undefined;
}) {
  const t = useTranslations("tracks.releaseDay.form");
  const [typed, setTyped] = useState(url);
  const suggested = storeNameOf(typed.trim()) ?? t("listen");
  return (
    <div className="grid gap-3 border-s-2 border-border ps-3 sm:grid-cols-[2fr_1fr]">
      <FormField
        id={`url${row}`}
        label={t("url", { number: row })}
        type="url"
        inputMode="url"
        dir="ltr"
        placeholder="https://"
        defaultValue={url}
        error={urlError}
        onChange={(event) => setTyped(event.currentTarget.value)}
      />
      <FormField
        id={`label${row}`}
        label={t("label", { number: row })}
        hint={t("labelHint")}
        maxLength={RELEASE_LABEL_MAX}
        placeholder={suggested}
        defaultValue={label}
        error={labelError}
      />
    </div>
  );
}
