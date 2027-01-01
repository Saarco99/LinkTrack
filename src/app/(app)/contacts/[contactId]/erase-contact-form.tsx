"use client";

import { useServerAction } from "@/components/use-server-action";
import { useTranslations } from "next-intl";
import { Disclosure } from "@/components/disclosure";
import { FormError } from "@/components/form-error";
import { CheckboxField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { useFirstError } from "@/components/use-first-error";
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
  const [state, formAction, pending] = useServerAction(action, idleFormState);
  const form = useFirstError(state);

  return (
    <Disclosure heading={<h2 className="font-pixel text-xl">{t("heading")}</h2>}>
      <form ref={form} action={formAction} className="flex flex-col gap-3">
        <p className="text-sm">{t("description")}</p>
        <details className="text-sm text-muted-foreground">
          <summary className="tap-room cursor-pointer underline-offset-4 hover:underline">
            {t("detailsHeading")}
          </summary>
          <p className="pt-2">{t("details")}</p>
        </details>
        <FormError
          message={state.status === "error" ? (errorText(state.formError) ?? null) : null}
        />
        <CheckboxField
          id="confirm"
          label={t("confirm", { name })}
          error={state.status === "error" ? errorText(state.fieldErrors.confirm) : undefined}
        />
        <Button type="submit" variant="destructive" pending={pending} className="self-start">
          {pending ? t("deleting") : t("button")}
        </Button>
      </form>
    </Disclosure>
  );
}
