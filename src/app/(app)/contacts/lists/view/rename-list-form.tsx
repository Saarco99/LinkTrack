"use client";

import { useServerAction } from "@/components/use-server-action";
import { useTranslations } from "next-intl";
import { FormError } from "@/components/form-error";
import { FormField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { useFirstError } from "@/components/use-first-error";
import { idleFormState, type FormState } from "@/lib/form";
import { useListErrorText } from "../use-list-error-text";

export function RenameListForm({
  action,
  current,
}: {
  action: (state: FormState, formData: FormData) => Promise<FormState>;
  current: string;
}) {
  const t = useTranslations("contacts.lists");
  const errorText = useListErrorText();
  const [state, formAction, pending] = useServerAction(action, idleFormState);
  const form = useFirstError(state);
  const failed = state.status === "error" ? state : null;
  return (
    <form ref={form} action={formAction} className="flex flex-wrap items-end gap-3" noValidate>
      <FormError message={errorText(failed?.formError) ?? null} />
      <div className="w-full max-w-sm">
        <FormField
          id="name"
          label={t("rename")}
          hint={t("renameHint")}
          defaultValue={failed?.values.name ?? current}
          error={errorText(failed?.fieldErrors.name)}
        />
      </div>
      <Button type="submit" variant="secondary" pending={pending} className="mb-6">
        {t("save")}
      </Button>
    </form>
  );
}
