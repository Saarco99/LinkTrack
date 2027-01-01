"use client";

import { useTranslations } from "next-intl";
import {
  useId,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
  type RefObject,
} from "react";
import { useKeyboardOpen, usePinToKeyboard } from "@/components/message-editor/keyboard-viewport";
import { TagEditor, type TagEditorHandle } from "@/components/message-editor/tag-editor";
import { fieldTagClass } from "@/components/message-editor/tag-style";
import { useFieldLabels } from "@/components/message-editor/use-field-labels";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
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

type Part = "subject" | "body";

const MAIN_FIELDS: readonly MergeField[] = ["first_name", "track", "listen_link"];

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
  submits = true,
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
  /** False when the form sends the texts with inputs of its own. */
  submits?: boolean;
}) {
  const t = useTranslations("campaigns.message");
  const text = useTemplateText();
  const subjectRef = useRef<TagEditorHandle>(null);
  const bodyRef = useRef<TagEditorHandle>(null);
  const [target, setTarget] = useState<Part>("body");
  const part = withSubject ? target : "body";
  /** The caret is in one of the two texts. */
  const [typing, setTyping] = useState(false);
  const [picked, setPicked] = useState<{ part: Part; field: MergeField } | null>(null);
  const pickIn = (of: Part) => (field: MergeField | null) =>
    setPicked((current) => {
      if (field !== null) return { part: of, field };
      return current?.part === of ? null : current;
    });
  const editorOf = (of: Part) => (of === "subject" ? subjectRef : bodyRef).current;
  const enter = (of: Part) => {
    if (of !== target) {
      editorOf(target)?.unpick();
      setTarget(of);
    }
    setTyping(true);
  };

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
          onFocus={() => enter("subject")}
          onBlur={() => setTyping(false)}
          onPick={pickIn("subject")}
          problems={problemsOf("subject")}
          submits={submits}
          singleLine
        />
      ) : submits ? (
        <input type="hidden" name="subject" value={values.subject} />
      ) : null}
      <FieldBar
        target={part}
        typing={typing}
        picked={picked?.part === part ? picked.field : null}
        soundcloudLink={soundcloudLink === true}
        isRelease={isRelease}
        onAdd={insert}
        onRemove={() => editorOf(part)?.removePicked()}
        onChange={(field) => editorOf(part)?.changePicked(field)}
        onKeep={() => {
          editorOf(part)?.unpick();
          editorOf(part)?.focus();
        }}
      />
      <TagField
        ref={bodyRef}
        name="body"
        label={t("body")}
        {...(withSubject ? { hint: t("bodyHint") } : {})}
        value={values.body}
        onChange={(body) => onChange({ ...values, body })}
        onFocus={() => enter("body")}
        onBlur={() => setTyping(false)}
        onPick={pickIn("body")}
        problems={problemsOf("body")}
        submits={submits}
        warnings={[
          ...(noListenLink ? [t("noListenLink")] : []),
          ...(untrackedLink ? [t("untrackedLink")] : []),
        ]}
      />
    </>
  );
}

/** One labelled editor with its messages, and the hidden input a form submits. */
function TagField({
  ref,
  name,
  label,
  hint,
  value,
  onChange,
  onFocus,
  onBlur,
  onPick,
  problems,
  warnings = [],
  submits,
  singleLine = false,
}: {
  ref: RefObject<TagEditorHandle | null>;
  name: Part;
  label: string;
  hint?: string;
  value: string;
  onChange: (value: string) => void;
  onFocus: () => void;
  onBlur: () => void;
  onPick: (field: MergeField | null) => void;
  problems: readonly string[];
  warnings?: readonly string[];
  submits: boolean;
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
        onBlur={onBlur}
        onPick={onPick}
        singleLine={singleLine}
        aria-labelledby={`${id}-label`}
        aria-describedby={describedBy}
        aria-invalid={invalid ? true : undefined}
        aria-required
        {...(singleLine ? {} : { className: "min-h-64" })}
      />
      {submits ? <input type="hidden" name={name} value={value} /> : null}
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

/** The page keeps its height while the row is above the phone's keyboard. */
function FieldBar({ typing, ...props }: { typing: boolean } & Omit<FieldRowProps, "pinned">) {
  const t = useTranslations("campaigns.message");
  const labels = useFieldLabels();
  const pinned = useKeyboardOpen() && typing;
  return (
    <div
      role="group"
      aria-label={t("addTo", { part: props.target })}
      className="flex min-w-0 flex-col gap-2 max-sm:gap-1"
    >
      <p aria-hidden className="font-pixel text-sm text-muted-foreground max-sm:text-xs">
        {t("addTo", { part: props.target })}
      </p>
      <p aria-live="polite" className="sr-only">
        {props.picked === null ? null : t("tag.picked", { field: labels[props.picked] })}
      </p>
      <div className={pinned ? "invisible" : undefined}>
        <FieldRow {...props} picked={pinned ? null : props.picked} pinned={false} />
      </div>
      {pinned ? (
        <AboveKeyboard>
          <FieldRow {...props} pinned />
        </AboveKeyboard>
      ) : null}
    </div>
  );
}

function AboveKeyboard({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  usePinToKeyboard(ref);
  return (
    <div
      ref={ref}
      data-above-keyboard
      className="fixed inset-x-0 top-0 z-30 border-t border-border bg-background px-2 py-2"
    >
      {children}
    </div>
  );
}

interface FieldRowProps {
  target: Part;
  /** The tag that was pressed in the text: it can go or become another one. */
  picked: MergeField | null;
  soundcloudLink: boolean;
  isRelease: boolean;
  onAdd: (field: MergeField) => void;
  onRemove: () => void;
  onChange: (field: MergeField) => void;
  onKeep: () => void;
  pinned: boolean;
}

/**
 * The buttons that add a tag: the three main ones, and the rest behind "More".
 * While a tag is picked they make way for what can be done with it.
 */
function FieldRow({
  target,
  picked,
  soundcloudLink,
  isRelease,
  onAdd,
  onRemove,
  onChange,
  onKeep,
  pinned,
}: FieldRowProps) {
  const t = useTranslations("campaigns.message");
  const tFields = useTranslations("campaigns.fields");
  const labels = useFieldLabels();
  const listId = useId();
  const [open, setOpen] = useState(false);
  // Another tag, or none: the list belonged to the one before.
  const [seenPicked, setSeenPicked] = useState(picked);
  if (picked !== seenPicked) {
    setSeenPicked(picked);
    setOpen(false);
  }
  const offered = MERGE_FIELDS.filter(
    (field) =>
      (field !== "soundcloud_link" || soundcloudLink) && !(isRelease && isTrackOnlyField(field)),
  );
  const listed =
    picked === null
      ? offered.filter((field) => !MAIN_FIELDS.includes(field))
      : offered.filter(
          (field) => field !== picked && !(target === "subject" && isBodyOnlyField(field)),
        );

  const row = cn(
    "col-start-1 row-start-1 flex min-w-0 items-center gap-2",
    pinned ? "overflow-x-auto" : "flex-wrap max-sm:gap-1.5",
  );
  const addButton = (field: MergeField) => (
    <RowButton
      aria-label={t("addNamed", { field: labels[field] })}
      onClick={() => {
        setOpen(false);
        onAdd(field);
      }}
    >
      <span aria-hidden>+</span> {labels[field]}
    </RowButton>
  );
  const changeButton = (field: MergeField) => (
    <RowButton
      aria-label={t("tag.changeTo", { field: labels[field] })}
      onClick={() => {
        setOpen(false);
        onChange(field);
      }}
    >
      {labels[field]}
    </RowButton>
  );
  const listButton = (label: string) => (
    <RowButton
      className="text-muted-foreground"
      aria-expanded={open}
      aria-controls={listId}
      onClick={() => setOpen(!open)}
    >
      {label}
    </RowButton>
  );

  return (
    <div className={cn("flex min-w-0 gap-3", pinned ? "flex-col-reverse" : "flex-col")}>
      <div className="grid min-w-0">
        {pinned && picked !== null ? null : (
          // Keeps its room while a tag is picked, so the text below stays where it is.
          <div className={cn(row, picked === null ? undefined : "invisible")}>
            {MAIN_FIELDS.map((field) => (
              <span key={field} className="contents">
                {addButton(field)}
              </span>
            ))}
            {listButton(t("more"))}
          </div>
        )}
        {picked === null ? null : (
          <div className={row}>
            <span className={cn(fieldTagClass(picked), "text-sm")}>{labels[picked]}</span>
            <RowButton
              onClick={onRemove}
              aria-label={t("tag.removeNamed", { field: labels[picked] })}
            >
              {t("tag.remove")}
            </RowButton>
            {listButton(t("tag.change"))}
            <RowButton
              className="text-muted-foreground"
              onClick={onKeep}
              aria-label={t("tag.keepNamed", { field: labels[picked] })}
            >
              {t("tag.keep")}
            </RowButton>
          </div>
        )}
      </div>
      <ul
        id={listId}
        hidden={!open}
        className={cn(
          "grid grid-cols-2 gap-x-4 gap-y-3 border-s-2 border-signal ps-3",
          pinned && "max-h-[min(10rem,var(--room))] overflow-y-auto",
        )}
      >
        {listed.map((field) => (
          <li key={field} className="flex min-w-0 flex-col items-start gap-1">
            {picked === null ? addButton(field) : changeButton(field)}
            <span className="text-xs text-muted-foreground">{tFields(field)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function RowButton({
  className,
  ...props
}: Omit<ComponentProps<typeof Button>, "type" | "variant" | "className"> & {
  className?: string;
}) {
  return (
    <Button
      type="button"
      variant="outline"
      // Slim enough for the four buttons to share a phone's row.
      className={cn("max-sm:px-1.5", className)}
      // Keeps the caret, and a phone's keyboard, where they are.
      onMouseDown={(event) => event.preventDefault()}
      {...props}
    />
  );
}
