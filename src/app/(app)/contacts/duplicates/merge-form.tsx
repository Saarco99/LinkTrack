"use client";

import { useServerAction } from "@/components/use-server-action";
import { useTranslations } from "next-intl";
import { FormError } from "@/components/form-error";
import { CheckboxField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { useFirstError } from "@/components/use-first-error";
import { idleFormState, type FormState } from "@/lib/form";
import { useContactErrorText } from "../use-contact-error-text";

/** Pick which contact to keep, confirm, merge. */
export function MergeForm({
  action,
  sides,
  pairId,
}: {
  action: (state: FormState, formData: FormData) => Promise<FormState>;
  /** `detail`: an address or handle, since both may have the same name. */
  sides: { id: string; name: string; detail: string | null }[];
  /** Makes the field ids unique when several pairs are on the page. */
  pairId: string;
}) {
  const t = useTranslations("contacts.duplicates");
  const errorText = useContactErrorText();
  const [state, formAction, pending] = useServerAction(action, idleFormState);
  const form = useFirstError(state);
  const failed = state.status === "error" ? state : null;

  return (
    <form ref={form} action={formAction} className="flex flex-col gap-3">
      <FormError message={errorText(failed?.formError) ?? null} />
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">{t("keepLegend")}</legend>
        <div className="flex flex-wrap gap-2">
          {sides.map((side) => (
            <label
              key={side.id}
              className="flex cursor-pointer items-center gap-2 pixel-box border px-3 py-2 text-sm pointer-coarse:min-h-11 has-checked:border-primary has-checked:bg-primary/10"
            >
              <input
                type="radio"
                name="keep"
                value={side.id}
                defaultChecked={failed?.values.keep === side.id}
                className="shrink-0 accent-primary"
                data-invalid={failed?.fieldErrors.keep ? "" : undefined}
                aria-describedby={failed?.fieldErrors.keep ? `pick-one-${pairId}` : undefined}
              />
              <span className="min-w-0">
                {t("keep", { name: side.name, detail: side.detail ?? "none" })}
              </span>
            </label>
          ))}
        </div>
        {failed?.fieldErrors.keep ? (
          <p id={`pick-one-${pairId}`} className="text-xs text-destructive">
            {t("pickOne")}
          </p>
        ) : null}
      </fieldset>
      <CheckboxField
        id={`confirm-${pairId}`}
        name="confirm"
        label={t("confirm")}
        hint={t("confirmHint")}
        error={errorText(failed?.fieldErrors.confirm)}
      />
      <Button type="submit" pending={pending} className="self-start">
        {pending ? t("merging") : t("merge")}
      </Button>
    </form>
  );
}
