"use client";

import { useServerAction } from "@/components/use-server-action";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { FormError } from "@/components/form-error";
import { FormField } from "@/components/form-field";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { useErrorText } from "@/components/use-error-text";
import { useFirstError } from "@/components/use-first-error";
import { idleFormState } from "@/lib/form";
import { cn } from "@/lib/utils";
import {
  detectProvider,
  GUIDED_PROVIDERS,
  PROVIDER_PRESETS,
  type GuidedProvider,
} from "@/server/domain/email-providers";
import { saveGuidedEmailAccountAction } from "./actions";

export interface GuidedValues {
  provider: GuidedProvider | "";
  fromName: string;
  fromEmail: string;
}

const STEPS = ["step1", "step2", "step3"] as const;

export function GuidedEmailForm({
  initial,
  passwordSaved,
  canCancel,
}: {
  initial: GuidedValues;
  /** An account is saved, so leaving the form keeps it as it is. */
  canCancel: boolean;
  /** An app password is stored for this address; a blank field keeps it. */
  passwordSaved: boolean;
}) {
  const t = useTranslations("emailAccount.guided");
  const tErrors = useTranslations("emailAccount.errors");
  const errorText = useErrorText();
  const [state, formAction, pending] = useServerAction(saveGuidedEmailAccountAction, idleFormState);
  const form = useFirstError(state);
  const failed = state.status === "error" ? state : null;
  const [email, setEmail] = useState(failed?.values.fromEmail ?? initial.fromEmail);
  const [chosen, setChosen] = useState<GuidedProvider | "">(initial.provider);
  const detected = detectProvider(email);
  // What the address says wins until the artist picks another provider by hand.
  const provider: GuidedProvider | "" =
    chosen !== "" ? chosen : detected && detected !== "outlook" ? detected : "";

  const error = (name: string) => {
    const code = failed?.fieldErrors[name];
    if (code === "invalidEmail") return tErrors("invalidEmail");
    return errorText(code);
  };

  return (
    <form ref={form} action={formAction} className="flex max-w-xl flex-col gap-6" noValidate>
      <FormError message={errorText(failed?.formError) ?? null} />

      <FormField
        id="fromName"
        label={t("fromName")}
        hint={t("fromNameHint")}
        defaultValue={failed?.values.fromName ?? initial.fromName}
        autoComplete="name"
        error={error("fromName")}
      />
      <FormField
        id="fromEmail"
        type="email"
        label={t("fromEmail")}
        value={email}
        onChange={(event) => {
          setEmail(event.target.value);
          setChosen("");
        }}
        autoComplete="email"
        error={error("fromEmail")}
      />

      {detected === "outlook" ? (
        <Alert>
          <AlertDescription>{t("outlookNotYet")}</AlertDescription>
        </Alert>
      ) : null}

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-sm font-medium">{t("provider")}</legend>
        <div className="grid gap-2 sm:grid-cols-3">
          {GUIDED_PROVIDERS.map((option) => (
            <label
              key={option}
              className={cn(
                "flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-sm",
                provider === option ? "border-primary bg-primary/10" : "border-border",
              )}
            >
              <input
                type="radio"
                name="provider"
                value={option}
                checked={provider === option}
                onChange={() => setChosen(option)}
                data-invalid={provider === "" && failed?.fieldErrors.provider ? "" : undefined}
                aria-describedby={provider === "" ? "provider-needed" : undefined}
                className="accent-primary"
              />
              {t(`providers.${option}`)}
            </label>
          ))}
        </div>
        {provider === "" ? (
          <p
            id="provider-needed"
            className={cn(
              "text-xs",
              failed?.fieldErrors.provider ? "text-destructive" : "text-muted-foreground",
            )}
          >
            {t("pickProvider")}
          </p>
        ) : null}
      </fieldset>

      {provider !== "" ? (
        <section aria-labelledby="app-password-heading" className="flex flex-col gap-3">
          <h2 id="app-password-heading" className="font-medium">
            {t("appPasswordHeading")}
          </h2>
          <p className="text-sm text-muted-foreground">{t("appPasswordWhy")}</p>
          <ol className="flex list-decimal flex-col gap-1 ps-5 text-sm">
            {STEPS.map((step) => (
              <li key={step}>{t(`steps.${provider}.${step}`)}</li>
            ))}
          </ol>
          <a
            href={PROVIDER_PRESETS[provider].appPasswordUrl}
            target="_blank"
            rel="noopener noreferrer"
            className={cn(buttonVariants({ variant: "outline" }), "self-start")}
          >
            {t(`openPage.${provider}`)}
          </a>
          <FormField
            id="appPassword"
            type="password"
            label={t("appPassword")}
            hint={passwordSaved ? t("appPasswordSaved") : undefined}
            autoComplete="new-password"
            maxLength={500}
            error={error("appPassword")}
          />
        </section>
      ) : null}

      <div className="flex flex-wrap items-center gap-4">
        <Button type="submit" pending={pending}>
          {pending ? t("connecting") : t("connect")}
        </Button>
        {canCancel ? (
          <Link href="/settings/email" className={buttonVariants({ variant: "ghost" })}>
            {t("cancel")}
          </Link>
        ) : null}
        <Link
          href="/settings/email?setup=advanced"
          className="tap-room text-sm text-muted-foreground hover:text-foreground"
        >
          {t("advanced")}
        </Link>
      </div>
    </form>
  );
}
