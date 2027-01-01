"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { renderSVG } from "uqr";
import { CodeField } from "@/components/code-field";
import { FormError } from "@/components/form-error";
import { FormField } from "@/components/form-field";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { usePhone } from "@/components/use-phone";
import { authClient } from "@/lib/auth-client";
import { authErrorKey, type AuthErrorKey } from "@/lib/auth-errors";
import { authenticatorLink } from "@/lib/authenticator-link";
import { sendByHand } from "@/lib/form";
import { codeTyped } from "@/lib/one-time-code";
import { EmailPasswordLink } from "./email-password-link";

interface Setup {
  totpURI: string;
  backupCodes: string[];
}

function setupKeyFrom(totpURI: string): string {
  return new URL(totpURI).searchParams.get("secret") ?? "";
}

export function TwoFactorSettings({
  enabled,
  resetEmail,
}: {
  enabled: boolean;
  /** Where a password link can go; null when this instance cannot send email. */
  resetEmail: string | null;
}) {
  const t = useTranslations();
  const router = useRouter();
  const phone = usePhone();
  const [setup, setSetup] = useState<Setup | null>(null);
  const [pending, setPending] = useState(false);
  const [errorKey, setErrorKey] = useState<AuthErrorKey | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function run(action: () => Promise<{ error: { status?: number; code?: string } | null }>) {
    setPending(true);
    setErrorKey(null);
    setNotice(null);
    const { error } = await action();
    setPending(false);
    if (error) setErrorKey(authErrorKey(error));
    return !error;
  }

  async function start(form: FormData) {
    const password = String(form.get("password"));
    await run(async () => {
      const result = await authClient.twoFactor.enable({ password, method: "totp" });
      if (result.data?.method === "totp") {
        setSetup({ totpURI: result.data.totpURI, backupCodes: result.data.backupCodes });
      }
      return result;
    });
  }

  async function verify(form: FormData) {
    const typed = String(form.get("code"));
    const code = codeTyped(typed) ?? typed.trim();
    if (await run(() => authClient.twoFactor.verifyTotp({ code }))) {
      setSetup(null);
      setNotice(t("security.twoFactor.enabledMessage"));
      router.refresh();
    }
  }

  async function disable(form: FormData) {
    const password = String(form.get("password"));
    if (await run(() => authClient.twoFactor.disable({ password }))) {
      setNotice(t("security.twoFactor.disabledMessage"));
      router.refresh();
    }
  }

  const askPassword = enabled ? disable : start;

  return (
    <Card className="max-w-xl">
      <CardHeader>
        <CardTitle>
          <h2>
            {t("security.twoFactor.heading")}:{" "}
            {enabled ? t("security.twoFactor.statusOn") : t("security.twoFactor.statusOff")}
          </h2>
        </CardTitle>
        <CardDescription>{t("security.twoFactor.description")}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {notice ? (
          <Alert role="status">
            <AlertDescription>{notice}</AlertDescription>
          </Alert>
        ) : null}
        <FormError message={errorKey ? t(`auth.errors.${errorKey}`) : null} />

        {setup ? (
          <form
            action={verify}
            onSubmit={(event) => sendByHand(event, verify)}
            className="flex flex-col gap-4"
          >
            <p className="text-sm">{t("security.twoFactor.scan")}</p>
            {/* eslint-disable-next-line @next/next/no-img-element -- inline SVG data URI, nothing to optimize */}
            <img
              src={`data:image/svg+xml;utf8,${encodeURIComponent(renderSVG(setup.totpURI))}`}
              alt={t("security.twoFactor.qrAlt")}
              width={192}
              height={192}
              className="rounded-md bg-white p-2"
            />
            {phone ? (
              <div className="flex flex-col items-start gap-2">
                <a
                  href={authenticatorLink(setup.totpURI, phone, location.hostname)}
                  className={buttonVariants({ variant: "outline" })}
                >
                  {t("security.twoFactor.onThisPhone")}
                </a>
                <p className="text-xs text-muted-foreground">
                  {phone === "ios"
                    ? t("security.twoFactor.onThisIphoneHint")
                    : t("security.twoFactor.onThisPhoneHint")}
                </p>
              </div>
            ) : null}
            <dl className="flex flex-col gap-1 text-sm">
              <dt className="font-medium">{t("security.twoFactor.setupKey")}</dt>
              <dd>
                <code data-testid="totp-setup-key" className="break-all">
                  {setupKeyFrom(setup.totpURI)}
                </code>
              </dd>
              <dt className="mt-3 font-medium">{t("security.twoFactor.backupCodesHeading")}</dt>
              <dd className="text-muted-foreground">{t("security.twoFactor.backupCodesHint")}</dd>
              <dd>
                <ul data-testid="backup-codes" className="grid grid-cols-2 gap-1 font-mono">
                  {setup.backupCodes.map((code) => (
                    <li key={code}>{code}</li>
                  ))}
                </ul>
              </dd>
            </dl>
            {/* No sending by itself here: the backup codes above go away with it. */}
            <CodeField id="code" label={t("security.twoFactor.verifyLabel")} pending={pending} />
            <Button type="submit" pending={pending}>
              {pending ? t("security.twoFactor.verifying") : t("security.twoFactor.verify")}
            </Button>
          </form>
        ) : (
          <form
            action={askPassword}
            onSubmit={(event) => sendByHand(event, askPassword)}
            className="flex flex-col gap-4"
          >
            <FormField
              id="password"
              label={t("security.twoFactor.passwordLabel")}
              type="password"
              autoComplete="current-password"
              required
            />
            <Button type="submit" variant={enabled ? "destructive" : "default"} pending={pending}>
              {enabled
                ? pending
                  ? t("security.twoFactor.disabling")
                  : t("security.twoFactor.disable")
                : pending
                  ? t("security.twoFactor.starting")
                  : t("security.twoFactor.start")}
            </Button>
          </form>
        )}
        {!setup && resetEmail ? <EmailPasswordLink email={resetEmail} /> : null}
      </CardContent>
    </Card>
  );
}
