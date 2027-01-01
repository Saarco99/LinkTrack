"use client";

import { useServerAction } from "@/components/use-server-action";
import { useTranslations } from "next-intl";
import { FormError } from "@/components/form-error";
import { SelectField, TextareaField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { useFirstError } from "@/components/use-first-error";
import { idleFormState, type FormAction } from "@/lib/form";
import {
  TICKET_REPLY_MAX,
  TICKET_STATUSES,
  type TicketStatus,
} from "@/server/domain/support-tickets";

const KNOWN_ERRORS = ["reply_required", "too_long", "status", "not_found"] as const;
type KnownError = (typeof KNOWN_ERRORS)[number];

function isKnown(code: string): code is KnownError {
  return (KNOWN_ERRORS as readonly string[]).includes(code);
}

export function TicketForm({
  action,
  reply,
  status,
}: {
  /** updateTicketAction bound to the ticket (see FormAction). */
  action: FormAction;
  reply: string | null;
  status: TicketStatus;
}) {
  const t = useTranslations("admin.tickets");
  const statusLabel = useTranslations("tickets.status");
  const [state, formAction, pending, notReached] = useServerAction(action, idleFormState);
  const form = useFirstError(state);
  const failed = state.status === "error" ? state : null;
  const errorText = (code: string | undefined) =>
    code ? t(isKnown(code) ? `errors.${code}` : "errors.unknown") : undefined;
  // A ticket without an answer yet is most likely being answered now.
  const suggested: TicketStatus = status === "open" ? "answered" : status;

  return (
    <form ref={form} action={formAction} className="flex flex-col gap-4" noValidate>
      <TextareaField
        id="reply"
        label={t("reply")}
        hint={t("replyHint")}
        error={errorText(failed?.fieldErrors.reply)}
        defaultValue={failed?.values.reply ?? reply ?? ""}
        maxLength={TICKET_REPLY_MAX}
        rows={6}
      />
      <SelectField
        id="status"
        label={t("statusLabel")}
        error={errorText(failed?.fieldErrors.status)}
        defaultValue={failed?.values.status ?? suggested}
        options={TICKET_STATUSES.map((value) => ({ value, label: statusLabel(value) }))}
      />
      <FormError message={errorText(failed?.formError) ?? null} />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" pending={pending}>
          {t("save")}
        </Button>
        <p role="status" className="text-sm text-success">
          {state.status === "saved" && !notReached ? t("saved") : null}
        </p>
      </div>
      <p className="max-w-prose text-xs text-muted-foreground">{t("emailNote")}</p>
    </form>
  );
}
