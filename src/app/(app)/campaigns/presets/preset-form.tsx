"use client";

import { useServerAction } from "@/components/use-server-action";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { startTransition, useState } from "react";
import { FormError } from "@/components/form-error";
import { CheckboxField, FormField, SelectField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { useErrorText } from "@/components/use-error-text";
import { useFirstError } from "@/components/use-first-error";
import { idleFormState, sendByHand, type FormState } from "@/lib/form";
import { campaignLimits } from "@/server/domain/campaigns";
import { normalizeLineBreaks, type MessageValues } from "@/server/domain/message-compose";
import { MessageFields, messageIsValid } from "../message-fields";
import { SettingsFold, type AccountOption } from "../settings-fold";
import { refusedSettings, type SettingsValues } from "../settings-values";

type Option = { value: string; label: string };

export interface PresetFormValues {
  name: string;
  listName: string;
  subject: string;
  body: string;
  autoDraftOnNewTrack: string;
}

export function PresetForm({
  action,
  initial,
  settings: initialSettings,
  note,
  noListMatched = false,
  lists,
  accounts,
}: {
  action: (state: FormState, formData: FormData) => Promise<FormState>;
  initial: PresetFormValues;
  settings: SettingsValues;
  /** Where the settings come from. */
  note?: string | undefined;
  /** Made from a campaign whose people are not exactly one of the lists. */
  noListMatched?: boolean;
  lists: Option[];
  accounts: AccountOption[];
}) {
  const t = useTranslations("campaigns.presets.form");
  const errorText = useErrorText();
  const [state, formAction, pending] = useServerAction(action, idleFormState);
  const form = useFirstError(state);
  const failed = state.status === "error" ? state : null;
  // A box that is missing in a refused form was not ticked.
  const value = (name: keyof PresetFormValues) =>
    failed ? (failed.values[name] ?? "") : initial[name];
  const error = (name: string) => errorText(failed?.fieldErrors[name]);
  const [message, setMessage] = useState<MessageValues>({
    subject: value("subject"),
    body: normalizeLineBreaks(value("body")),
  });
  const [settings, setSettings] = useState(() =>
    failed ? refusedSettings(failed.values) : initialSettings,
  );
  const [seen, setSeen] = useState(state);
  if (state !== seen) {
    setSeen(state);
    if (state.status === "error") setSettings(refusedSettings(state.values));
  }

  return (
    <form
      ref={form}
      action={formAction}
      // Sent by hand, so React does not reset the fields after a refusal.
      onSubmit={(event) => sendByHand(event, (data) => startTransition(() => formAction(data)))}
      className="flex flex-col gap-6"
      noValidate
    >
      <FormError message={errorText(failed?.formError) ?? null} />
      {/* First, so following the link loses nothing typed below. */}
      {accounts.length === 0 ? (
        <div className="flex max-w-xl flex-col items-start gap-1 border-s-2 border-signal ps-3 text-sm">
          <p>{t("noAccount")}</p>
          <Link href="/settings/email" className="tap-room underline underline-offset-4">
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
          hint={noListMatched ? t("noListMatched") : undefined}
          defaultValue={value("listName")}
          options={[{ value: "", label: t("pickEachTime") }, ...lists]}
          error={error("listName")}
        />
      </div>

      <MessageFields
        values={message}
        onChange={setMessage}
        errors={{ subject: error("subject"), body: error("body") }}
      />

      <div className="max-w-xl">
        <SettingsFold
          values={settings}
          errors={failed?.fieldErrors ?? {}}
          accounts={accounts}
          note={failed ? undefined : note}
          forPreset
        />
      </div>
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
