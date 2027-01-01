"use client";

import { useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { CodeField } from "@/components/code-field";
import { FormError } from "@/components/form-error";
import { FormField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { authClient } from "@/lib/auth-client";
import { loadPage } from "@/lib/full-page-load";
import { authErrorKey, type AuthErrorKey } from "@/lib/auth-errors";
import { sendByHand } from "@/lib/form";
import { codeTyped } from "@/lib/one-time-code";

type Method = "totp" | "backup";

export function TwoFactorForm() {
  const t = useTranslations("auth");
  const [method, setMethod] = useState<Method>("totp");
  const [pending, setPending] = useState(false);
  const [errorKey, setErrorKey] = useState<AuthErrorKey | null>(null);

  // State arrives a moment late for a press on "Verify" right after the last digit.
  const sending = useRef(false);

  async function send(form: FormData) {
    if (sending.current) return;
    const typed = String(form.get("code"));
    sending.current = true;
    setPending(true);
    setErrorKey(null);
    const { error } =
      method === "totp"
        ? await authClient.twoFactor.verifyTotp({ code: codeTyped(typed) ?? typed.trim() })
        : await authClient.twoFactor.verifyBackupCode({ code: typed.trim() });
    if (error) {
      sending.current = false;
      setErrorKey(authErrorKey(error));
      setPending(false);
      return;
    }
    loadPage("/dashboard");
  }

  function switchMethod() {
    setMethod((current) => (current === "totp" ? "backup" : "totp"));
    setErrorKey(null);
  }

  return (
    <form
      action={send}
      onSubmit={(event) => sendByHand(event, send)}
      className="flex flex-col gap-4"
    >
      <p className="text-sm text-muted-foreground">
        {method === "totp" ? t("twoFactor.totpDescription") : t("twoFactor.backupDescription")}
      </p>
      <FormError message={errorKey ? t(`errors.${errorKey}`) : null} />
      {method === "totp" ? (
        <CodeField
          key="totp"
          id="code"
          label={t("twoFactor.codeLabel")}
          sendsItself
          pending={pending}
          autoFocus
        />
      ) : (
        <FormField
          key="backup"
          id="code"
          label={t("twoFactor.backupCodeLabel")}
          autoComplete="off"
          required
          autoFocus
        />
      )}
      <Button type="submit" pending={pending}>
        {pending ? t("twoFactor.pending") : t("twoFactor.submit")}
      </Button>
      <Button type="button" variant="link" onClick={switchMethod}>
        {method === "totp" ? t("twoFactor.useBackupCode") : t("twoFactor.useAuthenticator")}
      </Button>
    </form>
  );
}
