"use client";

import { useTranslations } from "next-intl";
import { useActionState, useState } from "react";
import { FormError } from "@/components/form-error";
import { FormField, SelectField } from "@/components/form-field";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { useErrorText } from "@/components/use-error-text";
import type messages from "@/i18n/messages/en.json";
import { idleFormState } from "@/lib/form";
import {
  CONNECTION_SECURITIES,
  EMAIL_ACCOUNT_LIMITS,
  type EMAIL_ACCOUNT_FIELDS,
} from "@/server/domain/email-account";
import { saveEmailAccountAction } from "./actions";

export type EmailAccountFormValues = Record<(typeof EMAIL_ACCOUNT_FIELDS)[number], string>;

type EmailAccountErrorKey = keyof (typeof messages)["emailAccount"]["errors"];

/** Codes specific to this form first, then the shared form errors. */
function useEmailAccountErrorText() {
  const t = useTranslations("emailAccount.errors");
  const shared = useErrorText();
  return (code: string | undefined) =>
    code !== undefined && t.has(code as EmailAccountErrorKey)
      ? t(code as EmailAccountErrorKey)
      : shared(code);
}

export function EmailAccountForm({
  initial,
  stored,
}: {
  initial: EmailAccountFormValues;
  /** Which passwords are already saved; a blank field keeps them. Null for a new account. */
  stored: { smtp: boolean; imap: boolean } | null;
}) {
  const t = useTranslations("emailAccount.form");
  const tForms = useTranslations("forms");
  const errorText = useEmailAccountErrorText();
  const [state, formAction, pending] = useActionState(saveEmailAccountAction, idleFormState);
  // Only to show the warning next to an unencrypted choice.
  const [smtpSecurity, setSmtpSecurity] = useState(initial.smtpSecurity);
  const [imapSecurity, setImapSecurity] = useState(initial.imapSecurity);

  // React resets a form after its action. Feeding the typed values back as
  // defaults keeps them when validation fails; passwords are never sent back.
  const field = (name: keyof EmailAccountFormValues) => ({
    id: name,
    label: t(`fields.${name}`),
    defaultValue: state.status === "error" ? (state.values[name] ?? "") : initial[name],
    error: state.status === "error" ? errorText(state.fieldErrors[name]) : undefined,
  });
  const passwordField = (name: "smtpPassword" | "imapPassword", saved: boolean) => ({
    id: name,
    label: t(`fields.${name}`),
    type: "password",
    // Keeps the browser from filling in the LinkTrack sign-in password.
    autoComplete: "new-password",
    spellCheck: false,
    hint: saved ? t("passwordSaved") : t("passwordHint"),
    error: state.status === "error" ? errorText(state.fieldErrors[name]) : undefined,
  });
  const securityOptions = CONNECTION_SECURITIES.map((value) => ({
    value,
    label: t(`security.${value}`),
  }));
  const serverFields = "grid gap-4 md:grid-cols-2";

  return (
    <form action={formAction} className="flex flex-col gap-8" noValidate>
      <FormError message={state.status === "error" ? (errorText(state.formError) ?? null) : null} />

      <fieldset className="flex flex-col gap-4">
        <legend className="mb-2 text-lg font-medium">{t("senderHeading")}</legend>
        <div className={serverFields}>
          <FormField {...field("fromName")} hint={t("fromNameHint")} required maxLength={100} />
          <FormField
            {...field("fromEmail")}
            type="email"
            autoComplete="email"
            spellCheck={false}
            required
            maxLength={320}
          />
        </div>
      </fieldset>

      <fieldset className="flex flex-col gap-4">
        <legend className="mb-2 text-lg font-medium">{t("smtpHeading")}</legend>
        <p className="text-sm text-muted-foreground">{t("smtpDescription")}</p>
        <div className={serverFields}>
          <FormField
            {...field("smtpHost")}
            autoComplete="off"
            spellCheck={false}
            required
            maxLength={253}
          />
          <FormField {...field("smtpPort")} inputMode="numeric" required maxLength={5} />
          <SelectField
            {...field("smtpSecurity")}
            options={securityOptions}
            onChange={(event) => setSmtpSecurity(event.target.value)}
          />
          <FormField
            {...field("smtpUsername")}
            autoComplete="off"
            spellCheck={false}
            required
            maxLength={320}
          />
          <FormField {...passwordField("smtpPassword", stored?.smtp === true)} maxLength={500} />
        </div>
        {smtpSecurity === "none" ? <UnencryptedWarning /> : null}
      </fieldset>

      <fieldset className="flex flex-col gap-4">
        <legend className="mb-2 text-lg font-medium">{t("imapHeading")}</legend>
        <p className="text-sm text-muted-foreground">{t("imapDescription")}</p>
        <div className={serverFields}>
          <FormField {...field("imapHost")} autoComplete="off" spellCheck={false} maxLength={253} />
          <FormField {...field("imapPort")} inputMode="numeric" placeholder="993" maxLength={5} />
          <SelectField
            {...field("imapSecurity")}
            options={securityOptions}
            onChange={(event) => setImapSecurity(event.target.value)}
          />
          <FormField
            {...field("imapUsername")}
            autoComplete="off"
            spellCheck={false}
            maxLength={320}
          />
          <FormField {...passwordField("imapPassword", stored?.imap === true)} maxLength={500} />
        </div>
        {imapSecurity === "none" ? <UnencryptedWarning /> : null}
      </fieldset>

      <fieldset className="flex flex-col gap-4">
        <legend className="mb-2 text-lg font-medium">{t("limitsHeading")}</legend>
        <p className="text-sm text-muted-foreground">{t("limitsDescription")}</p>
        <div className="grid gap-4 md:grid-cols-3">
          <FormField
            {...field("dailyCap")}
            hint={t("dailyCapHint", EMAIL_ACCOUNT_LIMITS.dailyCap)}
            inputMode="numeric"
            required
            maxLength={4}
          />
          <FormField
            {...field("paceMinSeconds")}
            hint={t("paceHint", EMAIL_ACCOUNT_LIMITS.paceSeconds)}
            inputMode="numeric"
            required
            maxLength={4}
          />
          <FormField {...field("paceMaxSeconds")} inputMode="numeric" required maxLength={4} />
        </div>
      </fieldset>

      <div className="flex items-center gap-4">
        <Button type="submit" disabled={pending}>
          {pending ? t("saving") : t("save")}
        </Button>
        <p role="status" className="text-sm text-muted-foreground">
          {state.status === "saved" ? tForms("saved") : null}
        </p>
      </div>
    </form>
  );
}

function UnencryptedWarning() {
  const t = useTranslations("emailAccount.form");
  return (
    <Alert variant="destructive" role="status">
      <AlertDescription>{t("unencryptedWarning")}</AlertDescription>
    </Alert>
  );
}
