"use client";

import { useTranslations } from "next-intl";
import { useActionState, useId, useState } from "react";
import { FormError } from "@/components/form-error";
import { FormField, TextareaField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { useErrorText } from "@/components/use-error-text";
import { campaignLimits } from "@/server/domain/campaigns";
import { parseTemplate } from "@/server/domain/merge-fields";
import { idleTemplateState, type TemplateState } from "../../template-state";
import { useTemplateText } from "../../use-template-text";
import { ProblemList } from "./problem-list";

/** One recipient's own text, behind a disclosure so the review list stays short. */
export function MessageEditor({
  action,
  initial,
}: {
  action: (state: TemplateState, formData: FormData) => Promise<TemplateState>;
  initial: { subject: string; body: string };
}) {
  const t = useTranslations("campaigns.review");
  const tMessage = useTranslations("campaigns.message");
  const errorText = useErrorText();
  const text = useTemplateText();
  const [state, formAction, pending] = useActionState(action, idleTemplateState);
  const [values, setValues] = useState(initial);
  // Field ids must be unique on a page that lists many editors.
  const idPrefix = useId();
  const failed = state.status === "error" ? state : null;
  const issues = [
    ...parseTemplate(values.subject, "subject").issues,
    ...parseTemplate(values.body, "body").issues,
  ].map(text.issue);
  const code = failed?.formError;
  const formError =
    code === "not_a_draft" || code === "not_found" ? t(`errors.${code}`) : errorText(code);

  return (
    <details className="group rounded-md border border-border">
      <summary className="cursor-pointer px-3 py-2 text-sm text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring">
        {t("edit")}
      </summary>
      <form action={formAction} className="flex flex-col gap-3 p-3" noValidate>
        <FormError message={formError ?? null} />
        {failed?.problem ? <ProblemList problem={failed.problem} /> : null}
        <FormField
          id={`${idPrefix}-subject`}
          name="subject"
          label={tMessage("subject")}
          value={values.subject}
          maxLength={campaignLimits.subject}
          onChange={(event) => setValues({ ...values, subject: event.target.value })}
          error={errorText(failed?.fieldErrors.subject)}
        />
        <TextareaField
          id={`${idPrefix}-body`}
          name="body"
          label={tMessage("body")}
          rows={10}
          value={values.body}
          maxLength={campaignLimits.body}
          onChange={(event) => setValues({ ...values, body: event.target.value })}
          error={errorText(failed?.fieldErrors.body)}
        />
        {issues.length > 0 ? (
          <ul className="flex flex-col gap-1 text-sm text-destructive" aria-live="polite">
            {issues.map((line, index) => (
              <li key={`${index}-${line}`}>{line}</li>
            ))}
          </ul>
        ) : null}
        <div className="flex items-center gap-3">
          <Button type="submit" size="sm" disabled={pending || issues.length > 0}>
            {t("savePersonal")}
          </Button>
          {state.status === "saved" ? (
            <span role="status" className="text-sm text-muted-foreground">
              {t("personalSaved")}
            </span>
          ) : null}
        </div>
      </form>
    </details>
  );
}
