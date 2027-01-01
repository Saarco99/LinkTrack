"use client";

import { useServerAction } from "@/components/use-server-action";
import { useTranslations } from "next-intl";
import { FormError } from "@/components/form-error";
import { FormField, TextareaField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { useFirstError } from "@/components/use-first-error";
import { idleFormState } from "@/lib/form";
import { TICKET_MESSAGE_MAX, TICKET_PAGE_MAX } from "@/server/domain/support-tickets";
import { submitTicketAction } from "./actions";

const KNOWN_ERRORS = ["required", "too_long", "rate_limited"] as const;
type KnownError = (typeof KNOWN_ERRORS)[number];

function isKnown(code: string): code is KnownError {
  return (KNOWN_ERRORS as readonly string[]).includes(code);
}

export function ReportForm({ page }: { page: string }) {
  const t = useTranslations("tickets");
  const [state, formAction, pending, notReached] = useServerAction(
    submitTicketAction,
    idleFormState,
  );
  const form = useFirstError(state);
  const failed = state.status === "error" ? state : null;
  const errorText = (code: string | undefined) =>
    code ? t(isKnown(code) ? `errors.${code}` : "errors.unknown") : undefined;

  return (
    <form ref={form} action={formAction} className="flex flex-col gap-4" noValidate>
      <TextareaField
        id="message"
        label={t("message")}
        hint={t("messageHint")}
        error={errorText(failed?.fieldErrors.message)}
        defaultValue={failed?.values.message ?? ""}
        maxLength={TICKET_MESSAGE_MAX}
        rows={6}
        required
      />
      <FormField
        id="page"
        label={t("page")}
        hint={t("pageHint")}
        error={errorText(failed?.fieldErrors.page)}
        defaultValue={failed?.values.page ?? page}
        maxLength={TICKET_PAGE_MAX}
        autoComplete="off"
      />
      <p className="text-xs text-muted-foreground">{t("privacy")}</p>
      <FormError message={errorText(failed?.formError) ?? null} />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" pending={pending}>
          {t("send")}
        </Button>
        <p role="status" className="text-sm text-success">
          {state.status === "saved" && !notReached ? t("sent") : null}
        </p>
      </div>
    </form>
  );
}
