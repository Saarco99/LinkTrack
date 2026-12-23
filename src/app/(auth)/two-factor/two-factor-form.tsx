"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { FormError } from "@/components/form-error";
import { FormField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { authClient } from "@/lib/auth-client";
import { authErrorKey, type AuthErrorKey } from "@/lib/auth-errors";
import { sendByHand } from "@/lib/form";

type Method = "totp" | "backup";

export function TwoFactorForm() {
  const t = useTranslations("auth");
  const router = useRouter();
  const [method, setMethod] = useState<Method>("totp");
  const [pending, setPending] = useState(false);
  const [errorKey, setErrorKey] = useState<AuthErrorKey | null>(null);

  async function send(form: FormData) {
    const code = String(form.get("code")).trim();
    setPending(true);
    setErrorKey(null);
    const { error } =
      method === "totp"
        ? await authClient.twoFactor.verifyTotp({ code })
        : await authClient.twoFactor.verifyBackupCode({ code });
    if (error) {
      setErrorKey(authErrorKey(error));
      setPending(false);
      return;
    }
    router.push("/dashboard");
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
        <FormField
          key="totp"
          id="code"
          label={t("twoFactor.codeLabel")}
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]{6}"
          maxLength={6}
          required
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
