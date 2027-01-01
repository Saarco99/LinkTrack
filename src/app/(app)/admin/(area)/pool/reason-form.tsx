"use client";

import { useServerAction } from "@/components/use-server-action";
import { useTranslations } from "next-intl";
import { useId } from "react";
import { FormError } from "@/components/form-error";
import { TextareaField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { useErrorText } from "@/components/use-error-text";
import { useFirstError } from "@/components/use-first-error";
import { idleFormState, type FormAction } from "@/lib/form";
import { ADMIN_REASON_MAX } from "@/server/domain/pool-reports";

/** A decision that needs a reason which the person reads. */
export function ReasonForm({
  action,
  label,
  hint,
  button,
}: {
  action: FormAction;
  label: string;
  hint: string;
  button: string;
}) {
  const t = useTranslations("admin.pool");
  const errorText = useErrorText();
  const id = useId();
  const [state, send, pending] = useServerAction(action, idleFormState);
  const form = useFirstError(state);
  const failed = state.status === "error" ? state : null;
  return (
    <form ref={form} action={send} className="flex max-w-xl flex-col gap-4" noValidate>
      <TextareaField
        id={`${id}-reason`}
        name="reason"
        label={label}
        hint={hint}
        defaultValue={failed?.values.reason ?? ""}
        maxLength={ADMIN_REASON_MAX}
        error={errorText(failed?.fieldErrors.reason)}
      />
      <FormError message={failed?.formError ? t("tooLate") : null} />
      <Button type="submit" variant="destructive" pending={pending} className="self-start">
        {button}
      </Button>
    </form>
  );
}
