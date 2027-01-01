"use client";

import { useTranslations } from "next-intl";
import { useId } from "react";
import { FormError } from "@/components/form-error";
import { FormField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { useErrorText } from "@/components/use-error-text";
import { useFirstError } from "@/components/use-first-error";
import { useServerAction } from "@/components/use-server-action";
import { PRIVATE_POOL_ADDERS, PRIVATE_POOL_NAME_MAX } from "@/server/domain/private-pool";
import type { PoolFormState, PoolValues } from "./actions";

/** The name of a pool and who may add tracks: when it is made, and in its settings. */
export function PoolForm({
  action,
  initial,
  submit,
}: {
  action: (previous: PoolFormState, formData: FormData) => Promise<PoolFormState>;
  initial: PoolValues;
  submit: string;
}) {
  const t = useTranslations("pool.private.make");
  const tForms = useTranslations("forms");
  const errorText = useErrorText();
  const ids = useId();
  const [state, send, pending, notReached] = useServerAction<PoolFormState>(action, {
    status: "idle",
  });
  const form = useFirstError(state);
  const failed = state.status === "error" ? state : null;
  const values = failed?.values ?? initial;
  return (
    <form ref={form} action={send} className="flex max-w-xl flex-col gap-6" noValidate>
      <FormError message={failed?.refused ? t("refused") : null} />
      <FormField
        id="name"
        label={t("name")}
        hint={t("nameHint")}
        defaultValue={values.name}
        maxLength={PRIVATE_POOL_NAME_MAX}
        autoComplete="off"
        required
        error={errorText(failed?.fieldErrors.name)}
      />
      <fieldset>
        <legend className="mb-2 text-sm font-medium">{t("adders")}</legend>
        <div className="flex flex-col gap-2">
          {PRIVATE_POOL_ADDERS.map((who) => (
            <label
              key={who}
              className="flex min-h-11 cursor-pointer items-start gap-3 border p-3 has-checked:border-primary-ink"
            >
              <input
                type="radio"
                name="adders"
                value={who}
                defaultChecked={values.adders === who}
                aria-labelledby={`${ids}-${who}`}
                aria-describedby={`${ids}-${who}-text`}
                className="mt-1 size-4 shrink-0 accent-primary focus-visible:outline-2 focus-visible:outline-ring"
              />
              <span className="flex min-w-0 flex-col">
                <span id={`${ids}-${who}`}>{t(`${who}.title`)}</span>
                <span id={`${ids}-${who}-text`} className="text-sm text-muted-foreground">
                  {t(`${who}.text`)}
                </span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="flex flex-wrap items-center gap-4">
        <Button type="submit" size="lg" pending={pending}>
          {submit}
        </Button>
        <p role="status" className="text-sm text-success empty:hidden">
          {state.status === "saved" && !notReached ? tForms("saved") : null}
        </p>
      </div>
    </form>
  );
}
