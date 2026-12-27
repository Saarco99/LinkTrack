"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useActionState, useState } from "react";
import { FormError } from "@/components/form-error";
import { CheckboxField, FormField, SelectField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { useErrorText } from "@/components/use-error-text";
import { useFirstError } from "@/components/use-first-error";
import { idleFormState, type FormState } from "@/lib/form";
import { campaignLimits } from "@/server/domain/campaigns";
import { normalizeLineBreaks, type MessageValues } from "@/server/domain/message-compose";
import { MessageFields, messageIsValid } from "../message-fields";

type Option = { value: string; label: string };

export interface PresetFormValues {
  name: string;
  listName: string;
  channelAccountId: string;
  subject: string;
  body: string;
  linkExpiryDays: string;
  allowDownload: string;
  autoDraftOnNewTrack: string;
}

export function PresetForm({
  action,
  initial,
  lists,
  accounts,
}: {
  action: (state: FormState, formData: FormData) => Promise<FormState>;
  initial: PresetFormValues;
  lists: Option[];
  accounts: Option[];
}) {
  const t = useTranslations("campaigns.presets.form");
  const errorText = useErrorText();
  const [state, formAction, pending] = useActionState(action, idleFormState);
  const form = useFirstError(state);
  const failed = state.status === "error" ? state : null;
  const value = (name: keyof PresetFormValues) => failed?.values[name] ?? initial[name];
  const error = (name: string) => errorText(failed?.fieldErrors[name]);
  const [message, setMessage] = useState<MessageValues>({
    subject: value("subject"),
    body: normalizeLineBreaks(value("body")),
  });

  return (
    <form ref={form} action={formAction} className="flex flex-col gap-6" noValidate>
      <FormError message={errorText(failed?.formError) ?? null} />
      {/* First, so following the link loses nothing typed below. */}
      {accounts.length === 0 ? (
        <div className="flex max-w-xl flex-col items-start gap-1 border-s-2 border-signal ps-3 text-sm">
          <p>{t("noAccount")}</p>
          <Link href="/settings/email" className="underline underline-offset-4">
            {t("connectEmail")}
          </Link>
        </div>
      ) : null}
      <div className="grid gap-4 md:grid-cols-2">
        <FormField
          id="name"
          label={t("name")}
          hint={t("nameHint")}
          defaultValue={value("name")}
          maxLength={campaignLimits.name}
          error={error("name")}
        />
        <SelectField
          id="listName"
          label={t("list")}
          defaultValue={value("listName")}
          options={[{ value: "", label: t("pickEachTime") }, ...lists]}
          error={error("listName")}
        />
        {accounts.length > 0 ? (
          <SelectField
            id="channelAccountId"
            label={t("account")}
            // Saved before an email was connected, it sends from the first account.
            defaultValue={value("channelAccountId") || accounts[0]?.value}
            options={accounts}
            error={error("channelAccountId")}
          />
        ) : null}
        <FormField
          id="linkExpiryDays"
          type="number"
          inputMode="numeric"
          label={t("linkExpiryDays")}
          min={campaignLimits.linkExpiryDays.min}
          max={campaignLimits.linkExpiryDays.max}
          defaultValue={value("linkExpiryDays")}
          className="w-32"
          error={error("linkExpiryDays")}
        />
      </div>

      <MessageFields
        values={message}
        onChange={setMessage}
        errors={{ subject: error("subject"), body: error("body") }}
      />

      <CheckboxField
        id="allowDownload"
        label={t("allowDownload")}
        defaultChecked={value("allowDownload") === "on"}
      />
      <CheckboxField
        id="autoDraftOnNewTrack"
        label={t("autoDraft")}
        hint={t("autoDraftHint")}
        defaultChecked={value("autoDraftOnNewTrack") === "on"}
      />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" pending={pending} disabled={!messageIsValid(message)}>
          {t("save")}
        </Button>
        {messageIsValid(message) ? null : <p className="text-sm text-signal">{t("fixFirst")}</p>}
      </div>
    </form>
  );
}
