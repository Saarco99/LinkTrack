"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useActionState, useState } from "react";
import { FormError } from "@/components/form-error";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { useErrorText } from "@/components/use-error-text";
import { MessageFields, messageIsValid } from "../../message-fields";
import { idleTemplateState, type TemplateState } from "../../template-state";
import { useTemplateText } from "../../use-template-text";
import {
  InboxCheckPanel,
  type InboxCheckSettings,
} from "@/components/deliverability/inbox-check-panel";
import type { DeliverabilityFix } from "@/server/domain/deliverability";

export function ComposeForm({
  action,
  initial,
  saved,
  reviewHref,
  recipientCount,
  inboxCheckSettings,
  soundcloudLink,
}: {
  action: (state: TemplateState, formData: FormData) => Promise<TemplateState>;
  initial: { subject: string; body: string };
  saved: boolean;
  reviewHref: string;
  recipientCount: number;
  inboxCheckSettings: InboxCheckSettings;
  /** The campaign's track has a SoundCloud link. */
  soundcloudLink: boolean;
}) {
  const t = useTranslations("campaigns.message");
  const errorText = useErrorText();
  const text = useTemplateText();
  const [state, formAction, pending] = useActionState(action, idleTemplateState);
  // Controlled, so React's reset after the action leaves the text in place.
  const [values, setValues] = useState(initial);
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

      <MessageFields
        values={values}
        onChange={setValues}
        errors={{ subject: fieldError("subject"), body: fieldError("body") }}
        soundcloudLink={soundcloudLink}
      />

      <InboxCheckPanel
        subject={values.subject}
        body={values.body}
        template={values}
        settings={inboxCheckSettings}
        onApplyFix={applyFix}
      />

      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={pending || !valid}>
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
