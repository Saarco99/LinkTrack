"use client";

import { useTranslations } from "next-intl";
import { useActionState } from "react";
import { FormError } from "@/components/form-error";
import { CheckboxField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { idleFormState, type FormState } from "@/lib/form";
import { useContactErrorText } from "../use-contact-error-text";

export function EraseContactForm({
  action,
  name,
}: {
  action: (state: FormState, formData: FormData) => Promise<FormState>;
  name: string;
}) {
  const t = useTranslations("contacts.erase");
  const errorText = useContactErrorText();
  const [state, formAction, pending] = useActionState(action, idleFormState);

  return (
    <section
      aria-labelledby="erase-heading"
      className="flex flex-col gap-3 rounded-lg border border-destructive/40 p-4"
    >
      <h2 id="erase-heading" className="text-lg font-medium">
        {t("heading")}
      </h2>
      <p className="text-sm text-muted-foreground">{t("description")}</p>
      <form action={formAction} className="flex flex-col gap-3">
        <FormError
          message={state.status === "error" ? (errorText(state.formError) ?? null) : null}
        />
        <CheckboxField
          id="confirm"
          label={t("confirm", { name })}
          error={state.status === "error" ? errorText(state.fieldErrors.confirm) : undefined}
        />
        <Button type="submit" variant="destructive" disabled={pending} className="self-start">
          {pending ? t("deleting") : t("button")}
        </Button>
      </form>
    </section>
  );
}
