"use client";

import { Check, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import { useActionState, useMemo, useState } from "react";
import { FormError } from "@/components/form-error";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { useErrorText } from "@/components/use-error-text";
import { cn } from "@/lib/utils";
import { messageParts, type MessageValues } from "@/server/domain/message-compose";
import type { PreviewSettings } from "@/server/domain/message-preview";
import type { PreviewData } from "@/server/repositories/campaigns";
import { MessageFields, messageIsValid } from "../../message-fields";
import { startTexts } from "../../start-texts";
import { idleTemplateState, type TemplateState } from "../../template-state";
import { useTemplateText } from "../../use-template-text";
import {
  InboxCheckPanel,
  type InboxCheckSettings,
} from "@/components/deliverability/inbox-check-panel";
import type { DeliverabilityFix } from "@/server/domain/deliverability";
import { MessagePreviewPanel } from "./message-preview";
import { SavedTemplates, type TemplateChoice } from "./saved-templates";
import { StartFrom } from "./start-from";

export function ComposeForm({
  action,
  saved,
  reviewHref,
  recipientsHref,
  preview,
  previewSettings,
  inboxCheckSettings,
  templates,
}: {
  action: (state: TemplateState, formData: FormData) => Promise<TemplateState>;
  /** The saved message with LF line breaks; null when nothing is saved yet. */
  saved: MessageValues | null;
  reviewHref: string;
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
  // Controlled, so React's reset after the action leaves the text in place.
  const [values, setValues] = useState<MessageValues>(saved ?? starts.friend);
  const soundcloudLink = preview.track.hasSoundCloudLink === true;
  const recipientCount = preview.recipients.length;
  const valid = messageIsValid(values, { soundcloudLink });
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

  return (
    <form action={formAction} className="flex flex-col gap-8" noValidate>
      <div className="grid gap-8 lg:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-6">
          <StartFrom values={values} starts={starts} onPick={setValues} />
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
            isRelease={preview.track.isRelease === true}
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
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-3">
              <Button type="submit" size="lg" disabled={pending || !valid}>
                {recipientCount > 0 ? t("saveAndCheck", { count: recipientCount }) : t("save")}
              </Button>
              {saved !== null || state.status === "saved" ? (
                <Link
                  href={reviewHref}
                  className={buttonVariants({ variant: "outline", size: "lg" })}
                >
                  {t("toReview")}
                </Link>
              ) : null}
            </div>
            <p className="text-sm text-muted-foreground">{t("nothingSent")}</p>
          </div>
          {state.status === "saved" ? <SavedNotice state={state} reviewHref={reviewHref} /> : null}
        </div>
      </div>

      <InboxCheckPanel
        subject={values.subject}
        body={values.body}
        template={values}
        settings={inboxCheckSettings}
        onApplyFix={applyFix}
      />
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
