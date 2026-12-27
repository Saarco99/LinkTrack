"use client";

import { useTranslations } from "next-intl";
import { useId, useRef, useState, type RefObject } from "react";
import { TagEditor, type TagEditorHandle } from "@/components/message-editor/tag-editor";
import { useFieldLabels } from "@/components/message-editor/use-field-labels";
import { Button } from "@/components/ui/button";
import { campaignLimits } from "@/server/domain/campaigns";
import {
  MERGE_FIELDS,
  findUntrackedLinks,
  isBodyOnlyField,
  isTrackOnlyField,
  parseTemplate,
  type MergeField,
  type TemplateOptions,
} from "@/server/domain/merge-fields";
import { textOverLimit, type MessageValues } from "@/server/domain/message-compose";
import { useTemplateText } from "./use-template-text";

type Part = keyof MessageValues;

const MAIN_FIELDS: readonly MergeField[] = ["first_name", "track", "listen_link"];
const MORE_FIELDS = MERGE_FIELDS.filter((field) => !MAIN_FIELDS.includes(field));

/** Whether the text can be saved: no template issue, and neither part too long. */
export function messageIsValid(values: MessageValues, options: TemplateOptions = {}): boolean {
  return (["subject", "body"] as const).every((part) => partIsValid(part, values[part], options));
}

export function partIsValid(
  part: "subject" | "body",
  text: string,
  options: TemplateOptions = {},
): boolean {
  return (
    parseTemplate(text, part, options).issues.length === 0 &&
    textOverLimit(text, campaignLimits[part]) === 0
  );
}

/**
 * Subject and message with fields as tags, the buttons that add them, and live
 * checks. Controlled by the parent, so a form reset after its action leaves
 * the text in place. Line breaks in `values` must be LF.
 */
export function MessageFields({
  values,
  onChange,
  errors,
  soundcloudLink,
  isRelease = false,
  withSubject = true,
}: {
  values: MessageValues;
  onChange: (values: MessageValues) => void;
  /** Already translated, from the server's validation. */
  errors?: Partial<Record<Part, string>>;
  /** Whether the campaign's track has a SoundCloud link; left out when no track is known. */
  soundcloudLink?: boolean;
  /** A release has a title only, so the buttons for a single track's details are left out. */
  isRelease?: boolean;
  /**
   * False for SoundCloud, Trackstack, Instagram and WhatsApp messages, which
   * have no subject line. The subject then goes along unchanged.
   */
  withSubject?: boolean;
}) {
  const t = useTranslations("campaigns.message");
  const text = useTemplateText();
  const subjectRef = useRef<TagEditorHandle>(null);
  const bodyRef = useRef<TagEditorHandle>(null);
  const [target, setTarget] = useState<Part>("body");

  const options: TemplateOptions = {
    ...(soundcloudLink === undefined ? {} : { soundcloudLink }),
    ...(isRelease ? { release: true } : {}),
  };
  const problemsOf = (part: Part): string[] => {
    const over = textOverLimit(values[part], campaignLimits[part]);
    const error = errors?.[part];
    return [
      ...parseTemplate(values[part], part, options).issues.map(text.issue),
      ...(over > 0 ? [t("overLimit", { count: over })] : []),
      ...(error ? [error] : []),
    ];
  };
  const noListenLink =
    values.body.trim() !== "" && !parseTemplate(values.body, "body").fields.includes("listen_link");
  const untrackedLink = findUntrackedLinks(values.body).length > 0;

  function insert(field: MergeField) {
    const editor =
      target === "subject" && !isBodyOnlyField(field) ? subjectRef.current : bodyRef.current;
    editor?.insert(field);
  }

  return (
    <>
      {withSubject ? (
        <TagField
          ref={subjectRef}
          name="subject"
          label={t("subject")}
          value={values.subject}
          onChange={(subject) => onChange({ ...values, subject })}
          onFocus={() => setTarget("subject")}
          problems={problemsOf("subject")}
          singleLine
        />
      ) : (
        <input type="hidden" name="subject" value={values.subject} />
      )}
      <TagField
        ref={bodyRef}
        name="body"
        label={t("body")}
        {...(withSubject ? { hint: t("bodyHint") } : {})}
        value={values.body}
        onChange={(body) => onChange({ ...values, body })}
        onFocus={() => setTarget("body")}
        problems={problemsOf("body")}
        warnings={[
          ...(noListenLink ? [t("noListenLink")] : []),
          ...(untrackedLink ? [t("untrackedLink")] : []),
        ]}
      />
      <AddFields
        target={withSubject ? target : "body"}
        soundcloudLink={soundcloudLink === true}
        isRelease={isRelease}
        onAdd={insert}
      />
    </>
  );
}

/** One labelled editor with its messages, and the hidden input the form submits. */
function TagField({
  ref,
  name,
  label,
  hint,
  value,
  onChange,
  onFocus,
  problems,
  warnings = [],
  singleLine = false,
}: {
  ref: RefObject<TagEditorHandle | null>;
  name: Part;
  label: string;
  hint?: string;
  value: string;
  onChange: (value: string) => void;
  onFocus: () => void;
  problems: readonly string[];
  warnings?: readonly string[];
  singleLine?: boolean;
}) {
  // A page can list many editors, so ids cannot come from the field's name.
  const id = useId();
  const invalid = problems.length > 0;
  const describedBy = [hint ? `${id}-hint` : null, `${id}-problems`].filter(Boolean).join(" ");
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {/* A <label> only works for form controls, so a click is passed on by hand. */}
      <span
        id={`${id}-label`}
        className="font-pixel text-sm leading-none select-none"
        onClick={() => ref.current?.focus()}
      >
        {label}
      </span>
      <TagEditor
        ref={ref}
        value={value}
        onChange={onChange}
        onFocus={onFocus}
        singleLine={singleLine}
        aria-labelledby={`${id}-label`}
        aria-describedby={describedBy}
        aria-invalid={invalid ? true : undefined}
        aria-required
        {...(singleLine ? {} : { className: "min-h-64" })}
      />
      <input type="hidden" name={name} value={value} />
      {hint ? (
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          {hint}
        </p>
      ) : null}
      <ul
        id={`${id}-problems`}
        className="flex flex-col gap-1 text-sm text-destructive empty:-mt-2"
        aria-live="polite"
      >
        {problems.map((line, index) => (
          <li key={`${index}-${line}`}>{line}</li>
        ))}
      </ul>
      {warnings.map((line) => (
        <p key={line} className="text-sm text-warning" role="status">
          {line}
        </p>
      ))}
    </div>
  );
}

/** The buttons that add a field: the three main ones, and the rest behind "More". */
function AddFields({
  target,
  soundcloudLink,
  isRelease,
  onAdd,
}: {
  target: Part;
  soundcloudLink: boolean;
  isRelease: boolean;
  onAdd: (field: MergeField) => void;
}) {
  const t = useTranslations("campaigns.message");
  const tFields = useTranslations("campaigns.fields");
  const labels = useFieldLabels();
  const listId = useId();
  const [open, setOpen] = useState(false);
  const more = MORE_FIELDS.filter(
    (field) =>
      (field !== "soundcloud_link" || soundcloudLink) && !(isRelease && isTrackOnlyField(field)),
  );

  const addButton = (field: MergeField) => (
    <Button
      type="button"
      variant="outline"
      aria-label={t("addNamed", { field: labels[field] })}
      // Keeps the caret, and a phone's keyboard, where they are.
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => {
        setOpen(false);
        onAdd(field);
      }}
    >
      <span aria-hidden>+</span> {labels[field]}
    </Button>
  );

  return (
    <fieldset className="flex min-w-0 flex-col gap-3">
      <legend className="mb-2 font-pixel text-sm text-muted-foreground">
        {t("addTo", { part: target })}
      </legend>
      <div className="flex flex-wrap gap-2">
        {MAIN_FIELDS.map((field) => (
          <span key={field} className="contents">
            {addButton(field)}
          </span>
        ))}
        <Button
          type="button"
          variant="outline"
          className="text-muted-foreground"
          aria-expanded={open}
          aria-controls={listId}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => setOpen(!open)}
        >
          {t("more")}
        </Button>
      </div>
      <ul
        id={listId}
        hidden={!open}
        className="grid grid-cols-2 gap-x-4 gap-y-3 border-s-2 border-signal ps-3"
      >
        {more.map((field) => (
          <li key={field} className="flex min-w-0 flex-col items-start gap-1">
            {addButton(field)}
            <span className="text-xs text-muted-foreground">{tFields(field)}</span>
          </li>
        ))}
      </ul>
    </fieldset>
  );
}
