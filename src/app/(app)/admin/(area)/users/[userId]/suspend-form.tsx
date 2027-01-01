"use client";

import { useServerAction } from "@/components/use-server-action";
import { useTranslations } from "next-intl";
import { FormError } from "@/components/form-error";
import { TextareaField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { useFirstError } from "@/components/use-first-error";
import { idleFormState, type FormAction } from "@/lib/form";

const KNOWN_ERRORS = [
  "reason_required",
  "reason_too_long",
  "self",
  "already",
  "not_found",
] as const;
type KnownError = (typeof KNOWN_ERRORS)[number];

function isKnown(code: string): code is KnownError {
  return (KNOWN_ERRORS as readonly string[]).includes(code);
}

/** `action` is suspendUserAction bound to the user (see FormAction). */
export function SuspendForm({ action }: { action: FormAction }) {
  const t = useTranslations("admin.user");
  const [state, formAction, pending] = useServerAction(action, idleFormState);
  const form = useFirstError(state);
  const failed = state.status === "error" ? state : null;
  const code = failed?.fieldErrors.reason ?? failed?.formError ?? null;
  const message = code ? t(isKnown(code) ? `errors.${code}` : "errors.unknown") : null;

  return (
    <form ref={form} action={formAction} className="flex flex-col gap-4" noValidate>
      <TextareaField
        id="reason"
        label={t("reason")}
        hint={t("reasonHint")}
        defaultValue={failed?.values.reason ?? ""}
      />
      <FormError message={message} />
      <Button type="submit" variant="destructive" pending={pending} className="self-start">
        {t("suspend")}
      </Button>
    </form>
  );
}
