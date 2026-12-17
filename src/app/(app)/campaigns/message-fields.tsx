"use client";

import { useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { FormField, TextareaField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { campaignLimits } from "@/server/domain/campaigns";
import {
  MERGE_FIELDS,
  findUntrackedLinks,
  parseTemplate,
  type MergeField,
  type TemplateOptions,
} from "@/server/domain/merge-fields";
import { useTemplateText } from "./use-template-text";

type Part = "subject" | "body";
export type MessageValues = Record<Part, string>;

// It has its own button, shown only when the track has a SoundCloud link.
const LISTED_FIELDS = MERGE_FIELDS.filter((field) => field !== "soundcloud_link");

/** Whether the text can be saved: true when neither part has a template issue. */
export function messageIsValid(values: MessageValues, options: TemplateOptions = {}): boolean {
  return (
    parseTemplate(values.subject, "subject", options).issues.length === 0 &&
    parseTemplate(values.body, "body", options).issues.length === 0
  );
}

/**
 * Subject and message with merge-field buttons and live checks. Controlled by
 * the parent, so a form reset after its action leaves the text in place.
 */
export function MessageFields({
  values,
  onChange,
  errors,
  soundcloudLink,
}: {
  values: MessageValues;
  onChange: (values: MessageValues) => void;
  /** Already translated, from the server's validation. */
  errors?: Partial<Record<Part, string>>;
  /** Whether the campaign's track has a SoundCloud link; left out when no track is known. */
  soundcloudLink?: boolean;
}) {
  const t = useTranslations("campaigns.message");
  const tFields = useTranslations("campaigns.fields");
  const text = useTemplateText();
  const subjectRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const [target, setTarget] = useState<Part>("body");

  const options: TemplateOptions = soundcloudLink === undefined ? {} : { soundcloudLink };
  const subjectCheck = parseTemplate(values.subject, "subject", options);
  const bodyCheck = parseTemplate(values.body, "body", options);
  const noListenLink = values.body.trim() !== "" && !bodyCheck.fields.includes("listen_link");
  const untrackedLink = findUntrackedLinks(values.body).length > 0;

  function insert(field: MergeField) {
    const element = target === "subject" ? subjectRef.current : bodyRef.current;
    const current = values[target];
    const start = element?.selectionStart ?? current.length;
    const end = element?.selectionEnd ?? current.length;
    const token = `{{${field}}}`;
    onChange({ ...values, [target]: current.slice(0, start) + token + current.slice(end) });
    // Put the caret after the inserted field once React has written the value.
    requestAnimationFrame(() => {
      element?.focus();
      element?.setSelectionRange(start + token.length, start + token.length);
    });
  }

  return (
    <>
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-sm font-medium">
          {t("insertField", { part: t(`parts.${target}`) })}
        </legend>
        <ul className="flex flex-wrap gap-2">
          {LISTED_FIELDS.map((field) => (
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
        {soundcloudLink ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <Button
              type="button"
              variant="outline"
              size="sm"
              title={tFields("soundcloud_link")}
              onClick={() => insert("soundcloud_link")}
            >
              {t("insertSoundCloud")}
            </Button>
            <p className="text-xs text-muted-foreground">{t("soundCloudHint")}</p>
          </div>
        ) : null}
      </fieldset>

      <div className="flex flex-col gap-2">
        <FormField
          ref={subjectRef}
          id="subject"
          label={t("subject")}
          value={values.subject}
          maxLength={campaignLimits.subject}
          onChange={(event) => onChange({ ...values, subject: event.target.value })}
          onFocus={() => setTarget("subject")}
          error={errors?.subject}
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
          onChange={(event) => onChange({ ...values, body: event.target.value })}
          onFocus={() => setTarget("body")}
          error={errors?.body}
        />
        <IssueList lines={bodyCheck.issues.map(text.issue)} />
        {noListenLink ? (
          <p className="text-sm text-amber-600 dark:text-amber-400" role="status">
            {t("noListenLink", { field: "{{listen_link}}" })}
          </p>
        ) : null}
        {untrackedLink ? (
          <p className="text-sm text-amber-600 dark:text-amber-400" role="status">
            {t("untrackedLink")}
          </p>
        ) : null}
      </div>
    </>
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
