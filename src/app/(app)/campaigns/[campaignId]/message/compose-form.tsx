"use client";

import { Check, TriangleAlert } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import {
  startTransition,
  useActionState,
  useCallback,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import { Button } from "@/components/ui/button";
import { useErrorText } from "@/components/use-error-text";
import { forgetTyped, keepTyped, readTyped, typedSince } from "@/lib/unsaved-message";
import { cn } from "@/lib/utils";
import type { OpenStep } from "@/server/domain/campaign-steps";
import { messageParts, type MessageValues } from "@/server/domain/message-compose";
import { openingText } from "@/server/domain/message-templates";
import type { PreviewSettings } from "@/server/domain/message-preview";
import type { PreviewData } from "@/server/services/campaign-preview";
import { MessageFields, messageIsValid } from "../../message-fields";
import { startTexts } from "../../start-texts";
import { StepBar, stepButtonClass } from "../../step-bar";
import { useStepGuard, type LeaveAnswer } from "../../step-guard";
import { idleTemplateState, type TemplateState } from "../../template-state";
import { useTemplateText } from "../../use-template-text";
import {
  InboxCheckPanel,
  type InboxCheckSettings,
} from "@/components/deliverability/inbox-check-panel";
import { useFirstError } from "@/components/use-first-error";
import type { DeliverabilityFix } from "@/server/domain/deliverability";
import { MessagePreviewPanel } from "./message-preview";
import { SavedTemplates, type TemplateChoice } from "./saved-templates";
import { StartFrom } from "./start-from";

const neverChanges = () => () => {};

export function ComposeForm({
  campaignId,
  action,
  saved,
  recipientsHref,
  preview,
  previewSettings,
  inboxCheckSettings,
  templates,
}: {
  campaignId: string;
  action: (state: TemplateState, formData: FormData) => Promise<TemplateState>;
  /** The saved message with LF line breaks; null when nothing is saved yet. */
  saved: MessageValues | null;
  recipientsHref: string;
  preview: PreviewData;
  previewSettings: PreviewSettings;
  inboxCheckSettings: InboxCheckSettings;
  /** The workspace's saved templates, to start from or add to. */
  templates: readonly TemplateChoice[];
}) {
  const t = useTranslations("campaigns.message");
  const tStarts = useTranslations("campaigns.message.starts");
  const errorText = useErrorText();
  const text = useTemplateText();
  const starts = useMemo(() => startTexts(tStarts), [tStarts]);
  const [state, formAction, pending] = useActionState(action, idleTemplateState);
  const form = useFirstError(state);
  // Controlled, so React's reset after the action leaves the text in place.
  const defaultTemplate = templates.find((template) => template.isDefault) ?? null;
  const opening = openingText(saved, defaultTemplate, starts);
  // Text typed here before and never saved, for instance before pressing Back.
  const stored = useSyncExternalStore(
    neverChanges,
    () => readTyped(campaignId),
    () => null,
  );
  const [typed, setTyped] = useState<MessageValues | null>(null);
  const values = typed ?? typedSince(stored, saved) ?? opening;
  const putBack = typed === null && values !== opening;
  const setValues = (next: MessageValues | ((current: MessageValues) => MessageValues)) =>
    setTyped(typeof next === "function" ? next(values) : next);
  /** Which of the two buttons was pressed, so only that one looks busy. */
  const [pressed, setPressed] = useState<"next" | "stay">("next");
  const soundcloudLink = preview.track.hasSoundCloudLink === true;
  const recipientCount = preview.recipients.length;
  const isRelease = preview.track.isRelease === true;
  const valid = messageIsValid(values, { soundcloudLink, release: isRelease });
  // What a reload would bring back. The text offered at first is not a change.
  const kept = opening;
  const changed = values.subject !== kept.subject || values.body !== kept.body;
  const failed = state.status === "error" ? state : null;
  const fieldError = (part: "subject" | "body") => errorText(failed?.fieldErrors[part]);
  function applyFix(fix: DeliverabilityFix) {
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

  // Another step in the step bar saves the text first, like the button.
  const guard = useCallback(
    (to: OpenStep): LeaveAnswer => {
      if (!changed) return "go";
      if (!valid) return "ask";
      const data = new FormData();
      data.set("subject", values.subject);
      data.set("body", values.body);
      data.set("then", to);
      startTransition(() => formAction(data));
      return "saving";
    },
    [changed, formAction, valid, values],
  );
  const forget = useCallback(() => forgetTyped(campaignId), [campaignId]);
  useStepGuard({ guard, unsaved: changed && !pending, onLeave: forget });

  useEffect(() => {
    if (typed === null) return;
    if (changed) keepTyped(campaignId, saved, typed);
    else forgetTyped(campaignId);
  }, [campaignId, changed, saved, typed]);

  return (
    <form ref={form} action={formAction} className="flex flex-col gap-8" noValidate>
      <div className="grid gap-8 lg:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-6">
          {putBack ? (
            <div
              role="status"
              className="flex flex-wrap items-center gap-x-4 gap-y-2 border-s-2 border-signal ps-3 text-sm"
            >
              <p>{t("putBack.text")}</p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  forget();
                  setTyped(opening);
                }}
              >
                {t(saved === null ? "putBack.startOver" : "putBack.useSaved")}
              </Button>
            </div>
          ) : null}
          <StartFrom values={values} starts={starts} templates={templates} onPick={setValues} />
          <SavedTemplates
            values={values}
            starts={starts}
            templates={templates}
            canSave={valid}
            onPick={setValues}
          />
          <MessageFields
            values={values}
            onChange={setValues}
            errors={{ subject: fieldError("subject"), body: fieldError("body") }}
            soundcloudLink={soundcloudLink}
            isRelease={isRelease}
          />
        </div>

        <div className="flex min-w-0 flex-col gap-5 self-start lg:sticky lg:top-6">
          <MessagePreviewPanel
            values={values}
            data={preview}
            settings={previewSettings}
            recipientsHref={recipientsHref}
          />
          <CheckLine values={values} trackTitle={preview.track.title} />
        </div>
      </div>

      <InboxCheckPanel
        subject={values.subject}
        body={values.body}
        template={values}
        settings={inboxCheckSettings}
        onApplyFix={applyFix}
      />

      <StepBar
        note={valid ? t(recipientCount > 0 ? "nothingSent" : "nobodyYet") : t("fixFirst")}
        message={
          failed?.formError || failed?.problem ? (
            <div role="alert" className="flex flex-col gap-1 text-sm text-destructive">
              {failed.formError ? <p>{errorText(failed.formError)}</p> : null}
              {failed.problem
                ? text.problem(failed.problem).map((line) => <p key={line}>{line}</p>)
                : null}
            </div>
          ) : state.status === "saved" && !changed ? (
            <SavedNotice state={state} />
          ) : null
        }
      >
        <Button
          type="submit"
          name="then"
          // A message nobody gets has nothing to review yet.
          value={recipientCount > 0 ? "review" : "recipients"}
          size="lg"
          pending={pending && pressed === "next"}
          disabled={pending || !valid}
          onClick={() => setPressed("next")}
          className={stepButtonClass}
        >
          {recipientCount > 0 ? t("next", { count: recipientCount }) : t("nextPeople")}
        </Button>
        <Button
          type="submit"
          name="then"
          value="stay"
          size="lg"
          variant="outline"
          pending={pending && pressed === "stay"}
          disabled={pending || !valid}
          onClick={() => setPressed("stay")}
          className="max-sm:px-3"
        >
          {t("saveAndStay")}
        </Button>
      </StepBar>
    </form>
  );
}

/** One line that says whether the message has what it needs, or what is missing. */
function CheckLine({ values, trackTitle }: { values: MessageValues; trackTitle: string }) {
  const t = useTranslations("campaigns.message.check");
  const format = useFormatter();
  const parts = messageParts(values, trackTitle);
  const missing = (["name", "track", "listenLink"] as const).filter((part) => !parts[part]);
  const complete = missing.length === 0;
  return (
    <p
      role="status"
      className={cn("flex items-start gap-2 text-sm", complete ? "text-success" : "text-signal")}
    >
      {complete ? (
        <Check aria-hidden className="mt-0.5 size-4 shrink-0" />
      ) : (
        <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
      )}
      {complete
        ? t("complete")
        : t("missing", { parts: format.list(missing.map((part) => t(part))) })}
    </p>
  );
}

function SavedNotice({ state }: { state: Extract<TemplateState, { status: "saved" }> }) {
  const t = useTranslations("campaigns.message");
  const tNotice = useTranslations("campaigns.notice");
  const text = useTemplateText();
  return (
    <div role="status" className="flex flex-col gap-1 text-sm">
      <p className="text-success">
        {tNotice("message", { updated: state.rendered, kept: state.personal })}
      </p>
      {state.missing.length > 0 ? (
        <p>{t("missingForAll", { fields: text.fields(state.missing) })}</p>
      ) : null}
      {state.unrendered > 0 ? <p>{t("unrendered", { count: state.unrendered })}</p> : null}
    </div>
  );
}
