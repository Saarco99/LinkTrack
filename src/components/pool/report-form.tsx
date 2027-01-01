"use client";

import { useServerAction } from "@/components/use-server-action";
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState } from "react";
import { FormError } from "@/components/form-error";
import { SelectField, TextareaField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { useErrorText } from "@/components/use-error-text";
import { useFirstError } from "@/components/use-first-error";
import type { FieldErrors, FormValues } from "@/lib/form";
import {
  MESSAGE_REPORT_REASONS,
  REPORT_REASONS,
  REPORT_WORDS_MAX,
} from "@/server/domain/pool-reports";

export type ReportState =
  | { status: "idle" }
  | { status: "sent" }
  | {
      status: "error";
      values: FormValues;
      fieldErrors: FieldErrors;
      problem: "gone" | "already" | "too_many" | "failed" | null;
    };

/**
 * "Report" under a message in a chat: closed until somebody needs it. In a
 * place of its own, as for a track, it is open from the start.
 */
export function ReportForm({
  action,
  about = "track",
  title,
  reported,
  onCancel,
}: {
  action: (state: ReportState, formData: FormData) => Promise<ReportState>;
  about?: "track" | "message";
  /** The track, or how the message begins. */
  title: string;
  /** They reported it before, and wait for a decision. */
  reported: boolean;
  /** Given where the form is open from the start: how to leave it. */
  onCancel?: () => void;
}) {
  const t = useTranslations("pool.report");
  const errorText = useErrorText();
  const id = useId();
  const [open, setOpen] = useState(onCancel !== undefined);
  const [state, send, pending, notReached] = useServerAction<ReportState>(
    action,
    { status: "idle" },
    { quiet: true },
  );
  const form = useFirstError(state);
  const button = useRef<HTMLButtonElement>(null);
  const answer = useRef<HTMLParagraphElement>(null);
  // Where the keyboard goes after a press. Only then: a page Next.js kept
  // hidden runs its effects again when it comes back.
  const next = useRef<"form" | "button" | "answer" | null>(onCancel ? "form" : null);
  useEffect(() => {
    if (next.current === "form") form.current?.querySelector("select")?.focus();
    else if (next.current === "button") button.current?.focus();
    else if (next.current === "answer" && state.status === "sent") answer.current?.focus();
    else return;
    next.current = null;
  }, [open, state, form]);

  const failed = state.status === "error" ? state : null;
  const waits = reported || state.status === "sent" || failed?.problem === "already";
  const values = failed?.values ?? {};
  const problem = notReached ? "failed" : (failed?.problem ?? null);
  const problemText =
    problem === null
      ? null
      : problem === "gone"
        ? t(`errors.gone.${about}`)
        : t(`errors.${problem}`);
  return (
    <div className="flex flex-col gap-3">
      <p ref={answer} role="status" tabIndex={-1} className="text-sm outline-none empty:hidden">
        {state.status === "sent" ? t("sent") : waits ? t("errors.already") : null}
      </p>
      {waits ? null : open ? (
        <form
          ref={form}
          action={send}
          onSubmit={() => {
            next.current = "answer";
          }}
          aria-label={t(`title.${about}`)}
          className="flex max-w-xl flex-col gap-4 border-t pt-4"
          noValidate
        >
          <SelectField
            // React's reset after an action puts a select back to its first option.
            key={`reason-${values.reason}`}
            id={`${id}-reason`}
            name="reason"
            label={t("reason")}
            defaultValue={values.reason ?? ""}
            options={[
              { value: "", label: t("pick") },
              ...(about === "track" ? REPORT_REASONS : MESSAGE_REPORT_REASONS).map((reason) => ({
                value: reason,
                label: t(`reasons.${reason}`),
              })),
            ]}
            error={errorText(failed?.fieldErrors.reason)}
          />
          <TextareaField
            id={`${id}-words`}
            name="words"
            label={t("words")}
            hint={t(`wordsHint.${about}`)}
            defaultValue={values.words ?? ""}
            maxLength={REPORT_WORDS_MAX}
            rows={3}
            error={errorText(failed?.fieldErrors.words)}
          />
          <p className="text-xs text-muted-foreground">{t(`private.${about}`)}</p>
          <FormError message={problemText} />
          <div className="flex flex-wrap gap-3">
            <Button type="submit" pending={pending}>
              {t("send")}
            </Button>
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                if (onCancel) return onCancel();
                next.current = "button";
                setOpen(false);
              }}
            >
              {t("cancel")}
            </Button>
          </div>
        </form>
      ) : (
        <Button
          ref={button}
          type="button"
          variant="ghost"
          size="sm"
          className="self-start text-muted-foreground"
          aria-label={t(`buttonLabel.${about}`, { title })}
          onClick={() => {
            next.current = "form";
            setOpen(true);
          }}
        >
          {t("button")}
        </Button>
      )}
    </div>
  );
}
