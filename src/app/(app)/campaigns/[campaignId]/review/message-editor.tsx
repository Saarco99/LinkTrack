"use client";

import { askServer } from "@/components/press-notice";
import { useTranslations } from "next-intl";
import { useCallback, useRef, useState, useTransition } from "react";
import { FormError } from "@/components/form-error";
import { Button } from "@/components/ui/button";
import { useErrorText } from "@/components/use-error-text";
import { sendByHand } from "@/lib/form";
import { MessageFields, messageIsValid } from "../../message-fields";
import { idleTemplateState, type TemplateState } from "../../template-state";
import { ProblemList } from "./problem-list";
import { useMarkUnsaved, useUnsavedEdits } from "./unsaved-edits";
import {
  InboxCheckPanel,
  type InboxCheckSettings,
} from "@/components/deliverability/inbox-check-panel";
import type { DeliverabilityFix } from "@/server/domain/deliverability";

/** One recipient's own text, behind a disclosure so the message itself comes first. */
export function MessageEditor({
  action,
  messageId,
  words,
  initial,
  template,
  settings,
  recipientName,
  subjectEnabled,
  showInboxCheck,
  checkOwnText = false,
  soundcloudLink,
  isRelease,
}: {
  action: (state: TemplateState, formData: FormData) => Promise<TemplateState>;
  messageId: string;
  /** The print of what the message says on this page (`wordsPrint`). */
  words: string;
  initial: { subject: string; body: string };
  template: { subject: string; body: string };
  settings: InboxCheckSettings;
  recipientName: string;
  subjectEnabled: boolean;
  showInboxCheck: boolean;
  /** A follow-up has no shared template: the inbox check reads the text being edited. */
  checkOwnText?: boolean;
  /** The campaign's track has a SoundCloud link, so `{{soundcloud_link}}` works. */
  soundcloudLink: boolean;
  /** The campaign sends a release, which has no BPM, key or version of its own. */
  isRelease: boolean;
}) {
  const t = useTranslations("campaigns.review");
  const errorText = useErrorText();
  const { saidNow } = useUnsavedEdits();
  const [values, setValues] = useState(initial);
  const [saved, setSaved] = useState(initial);
  const [state, setState] = useState<TemplateState>(idleTemplateState);
  const [pending, startSaving] = useTransition();
  const editor = useRef<HTMLDetailsElement>(null);
  // A long review list starts an editor only where the artist opens one.
  const [opened, setOpened] = useState(false);
  // The form's button and the buttons that go on (approve, another step) both
  // save through here, so a failed save shows its error in this editor.
  const save = useCallback(
    () =>
      new Promise<boolean>((resolve) => {
        const sent = values;
        const data = new FormData();
        if (subjectEnabled) data.set("subject", sent.subject);
        data.set("body", sent.body);
        startSaving(async () => {
          const asked = await askServer(() => action(idleTemplateState, data));
          if (!asked.reached) {
            setState(idleTemplateState);
            return resolve(false);
          }
          const result = asked.answer;
          setState(result);
          if (result.status === "saved") {
            setSaved(sent);
            if (result.words) saidNow(messageId, words, result.words);
          } else if (editor.current) {
            editor.current.open = true;
            setOpened(true);
          }
          resolve(result.status === "saved");
        });
      }),
    [action, messageId, saidNow, subjectEnabled, values, words],
  );
  const saveText = async () => {
    await save();
  };
  const reset = useCallback(() => setValues(saved), [saved]);
  const unsaved = values.subject !== saved.subject || values.body !== saved.body;
  useMarkUnsaved(messageId, unsaved, save, reset);
  const failed = state.status === "error" ? state : null;
  const code = failed?.formError;
  const formError =
    code === "not_a_draft" || code === "not_found" ? t(`errors.${code}`) : errorText(code);
  function applyFix(fix: DeliverabilityFix) {
    // The fix changes the text in the editor, which still has to be saved.
    if (editor.current) editor.current.open = true;
    setValues((current) => {
      switch (fix) {
        case "personal_subject":
          return { ...current, subject: "{{first_name}}, a track for you" };
        case "add_greeting":
          return {
            ...current,
            body: `Hi {{first_name}},\n\n${current.body.replace(/^\s+/, "")}`,
          };
        case "add_personal_note":
          return {
            ...current,
            body: "Hi {{first_name}},\n\nI thought you might like this track.\n\n{{listen_link}}",
          };
        case "rewrite_personally":
          return {
            ...current,
            body: current.body.replace(
              /\b(?:click here|limited time|don't miss|do not miss)\b/gi,
              "I thought you might enjoy this",
            ),
          };
        case "reduce_exclamations":
          return { ...current, body: current.body.replace(/!{3,}/g, ".") };
        default:
          return current;
      }
    });
  }

  return (
    <div className="flex flex-col gap-3">
      <details
        ref={editor}
        className="group rounded-md border border-border"
        onToggle={(event) => {
          if (event.currentTarget.open) setOpened(true);
        }}
      >
        <summary className="cursor-pointer px-3 py-2 text-sm text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring">
          {t("edit")}
        </summary>
        <form
          className="flex flex-col gap-3 p-3"
          noValidate
          // save() sends the text on screen, so the form's own fields are not read.
          action={saveText}
          onSubmit={(event) => sendByHand(event, saveText)}
        >
          <FormError message={formError ?? null} />
          {failed?.problem ? <ProblemList problem={failed.problem} /> : null}
          {opened ? (
            <MessageFields
              values={values}
              onChange={setValues}
              errors={{
                subject: errorText(failed?.fieldErrors.subject),
                body: errorText(failed?.fieldErrors.body),
              }}
              soundcloudLink={soundcloudLink}
              isRelease={isRelease}
              withSubject={subjectEnabled}
            />
          ) : null}
          <div className="flex items-center gap-3">
            <Button
              type="submit"
              size="sm"
              pending={pending}
              disabled={!messageIsValid(values, { soundcloudLink, release: isRelease })}
            >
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
      {showInboxCheck ? (
        <InboxCheckPanel
          subject={values.subject}
          body={values.body}
          template={checkOwnText ? values : template}
          settings={settings}
          recipientName={recipientName}
          onApplyFix={applyFix}
          folded
        />
      ) : null}
    </div>
  );
}
