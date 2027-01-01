"use client";

import { useServerAction } from "@/components/use-server-action";
import { useTranslations } from "next-intl";
import { FormError } from "@/components/form-error";
import { FormField, SelectField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { useFirstError } from "@/components/use-first-error";
import { idleFormState, type FormAction } from "@/lib/form";

const KNOWN_ERRORS = [
  "plan_required",
  "note_required",
  "note_too_long",
  "end_invalid",
  "end_in_past",
  "no_workspace",
  "not_found",
] as const;
type KnownError = (typeof KNOWN_ERRORS)[number];

function isKnown(code: string): code is KnownError {
  return (KNOWN_ERRORS as readonly string[]).includes(code);
}

export function GrantForm({
  action,
  options,
}: {
  /** grantPlanAction bound to the user (see FormAction). */
  action: FormAction;
  options: { value: string; label: string }[];
}) {
  const t = useTranslations("admin.plan");
  const [state, formAction, pending, notReached] = useServerAction(action, idleFormState);
  const form = useFirstError(state);
  const failed = state.status === "error" ? state : null;
  const errorText = (code: string | undefined) =>
    code === undefined ? undefined : t(isKnown(code) ? `errors.${code}` : "errors.unknown");

  return (
    <form ref={form} action={formAction} className="flex flex-col gap-4" noValidate>
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField
          id="plan"
          label={t("plan")}
          options={options}
          defaultValue={failed?.values.plan}
          error={errorText(failed?.fieldErrors.plan)}
        />
        <FormField
          id="endsAt"
          type="date"
          label={t("endsAt")}
          hint={t("endsAtHint")}
          defaultValue={failed?.values.endsAt ?? ""}
          error={errorText(failed?.fieldErrors.endsAt)}
        />
      </div>
      <FormField
        id="note"
        label={t("note")}
        hint={t("noteHint")}
        maxLength={200}
        defaultValue={failed?.values.note ?? ""}
        error={errorText(failed?.fieldErrors.note)}
      />
      <FormError message={errorText(failed?.formError) ?? null} />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" pending={pending}>
          {t("give")}
        </Button>
        <p role="status" className="text-sm text-muted-foreground">
          {state.status === "saved" && !notReached ? t("saved") : null}
        </p>
      </div>
    </form>
  );
}
