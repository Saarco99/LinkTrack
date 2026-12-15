"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useActionState, useRef, useState } from "react";
import { FormError } from "@/components/form-error";
import { FormField, TextareaField } from "@/components/form-field";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { useErrorText } from "@/components/use-error-text";
import { campaignLimits } from "@/server/domain/campaigns";
import { MERGE_FIELDS, parseTemplate, type MergeField } from "@/server/domain/merge-fields";
import { idleTemplateState, type TemplateState } from "../../template-state";
import { useTemplateText } from "../../use-template-text";

type Part = "subject" | "body";

export function ComposeForm({
  action,
  initial,
  saved,
  reviewHref,
  recipientCount,
}: {
  action: (state: TemplateState, formData: FormData) => Promise<TemplateState>;
  initial: { subject: string; body: string };
  saved: boolean;
  reviewHref: string;
  recipientCount: number;
}) {
  const t = useTranslations("campaigns.message");
  const tFields = useTranslations("campaigns.fields");
  const errorText = useErrorText();
  const text = useTemplateText();
  const [state, formAction, pending] = useActionState(action, idleTemplateState);
  // Controlled, so React's reset after the action leaves the text in place.
  const [values, setValues] = useState(initial);
  const subjectRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const [target, setTarget] = useState<Part>("body");

  const subjectCheck = parseTemplate(values.subject, "subject");
  const bodyCheck = parseTemplate(values.body, "body");
  const noListenLink = values.body.trim() !== "" && !bodyCheck.fields.includes("listen_link");
  const failed = state.status === "error" ? state : null;
  const fieldError = (part: Part) => errorText(failed?.fieldErrors[part]);

  function insert(field: MergeField) {
    const element = target === "subject" ? subjectRef.current : bodyRef.current;
    const current = values[target];
    const start = element?.selectionStart ?? current.length;
    const end = element?.selectionEnd ?? current.length;
    const token = `{{${field}}}`;
    setValues({ ...values, [target]: current.slice(0, start) + token + current.slice(end) });
    // Put the caret after the inserted field once React has written the value.
    requestAnimationFrame(() => {
      element?.focus();
      element?.setSelectionRange(start + token.length, start + token.length);
    });
  }

  return (
    <form action={formAction} className="flex flex-col gap-5" noValidate>
      <FormError message={errorText(failed?.formError) ?? null} />
      {failed?.problem ? (
        <Alert variant="destructive" role="alert">
          <AlertDescription>
            <ul className="list-disc ps-5">
              {text.problem(failed.problem).map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      ) : null}
      {state.status === "saved" ? <SavedNotice state={state} reviewHref={reviewHref} /> : null}

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-sm font-medium">
          {t("insertField", { part: t(`parts.${target}`) })}
        </legend>
        <ul className="flex flex-wrap gap-2">
          {MERGE_FIELDS.map((field) => (
            <li key={field}>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="font-mono"
                title={tFields(field)}
                aria-label={t("insertNamed", { field: tFields(field) })}
                onClick={() => insert(field)}
              >
                {`{{${field}}}`}
              </Button>
            </li>
          ))}
        </ul>
      </fieldset>

      <div className="flex flex-col gap-2">
        <FormField
          ref={subjectRef}
          id="subject"
          label={t("subject")}
          value={values.subject}
          maxLength={campaignLimits.subject}
          onChange={(event) => setValues({ ...values, subject: event.target.value })}
          onFocus={() => setTarget("subject")}
          error={fieldError("subject")}
        />
        <IssueList lines={subjectCheck.issues.map(text.issue)} />
      </div>
      <div className="flex flex-col gap-2">
        <TextareaField
          ref={bodyRef}
          id="body"
          label={t("body")}
          hint={t("bodyHint")}
          rows={14}
          value={values.body}
          maxLength={campaignLimits.body}
          onChange={(event) => setValues({ ...values, body: event.target.value })}
          onFocus={() => setTarget("body")}
          error={fieldError("body")}
        />
        <IssueList lines={bodyCheck.issues.map(text.issue)} />
        {noListenLink ? (
          <p className="text-sm text-amber-600 dark:text-amber-400" role="status">
            {t("noListenLink", { field: "{{listen_link}}" })}
          </p>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="submit"
          disabled={pending || subjectCheck.issues.length > 0 || bodyCheck.issues.length > 0}
        >
          {recipientCount > 0 ? t("saveAndRender", { count: recipientCount }) : t("save")}
        </Button>
        {saved || state.status === "saved" ? (
          <Link href={reviewHref} className={buttonVariants({ variant: "outline" })}>
            {t("toReview")}
          </Link>
        ) : null}
      </div>
    </form>
  );
}

function IssueList({ lines }: { lines: string[] }) {
  if (lines.length === 0) return null;
  return (
    <ul className="flex flex-col gap-1 text-sm text-destructive" aria-live="polite">
      {lines.map((line, index) => (
        <li key={`${index}-${line}`}>{line}</li>
      ))}
    </ul>
  );
}

function SavedNotice({
  state,
  reviewHref,
}: {
  state: Extract<TemplateState, { status: "saved" }>;
  reviewHref: string;
}) {
  const t = useTranslations("campaigns.message");
  const text = useTemplateText();
  return (
    <Alert role="status">
      <AlertDescription className="flex flex-col gap-1">
        <span>{t("savedNotice", { rendered: state.rendered, personal: state.personal })}</span>
        {state.missing.length > 0 ? (
          <span>{t("missingForAll", { fields: text.fields(state.missing) })}</span>
        ) : null}
        {state.unrendered > 0 ? (
          <span>
            {t("unrendered", { count: state.unrendered })}{" "}
            <Link href={reviewHref} className="underline">
              {t("toReview")}
            </Link>
          </span>
        ) : null}
      </AlertDescription>
    </Alert>
  );
}
