"use client";

import { useTranslations } from "next-intl";
import { useActionState } from "react";
import { FormError } from "@/components/form-error";
import { TextareaField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { idleFormState } from "@/lib/form";
import { suspendUserAction } from "../actions";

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

export function SuspendForm({ userId }: { userId: string }) {
  const t = useTranslations("admin.user");
  const [state, formAction, pending] = useActionState(
    suspendUserAction.bind(null, userId),
    idleFormState,
  );
  const failed = state.status === "error" ? state : null;
  const code = failed?.fieldErrors.reason ?? failed?.formError ?? null;
  const message = code ? t(isKnown(code) ? `errors.${code}` : "errors.unknown") : null;

  return (
    <form action={formAction} className="flex flex-col gap-4" noValidate>
      <TextareaField
        id="reason"
        label={t("reason")}
        hint={t("reasonHint")}
        defaultValue={failed?.values.reason ?? ""}
      />
      <FormError message={message} />
      <Button type="submit" variant="destructive" disabled={pending} className="self-start">
        {t("suspend")}
      </Button>
    </form>
  );
}
