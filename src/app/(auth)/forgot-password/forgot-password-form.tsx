"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { FormError } from "@/components/form-error";
import { FormField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { authClient } from "@/lib/auth-client";
import { authErrorKey, type AuthErrorKey } from "@/lib/auth-errors";
import { RESET_PASSWORD_PATH } from "@/lib/auth-paths";
import { sendByHand } from "@/lib/form";

export function ForgotPasswordForm() {
  const t = useTranslations("auth");
  const [pending, setPending] = useState(false);
  const [errorKey, setErrorKey] = useState<AuthErrorKey | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);

  async function send(form: FormData) {
    const email = String(form.get("email"));
    setPending(true);
    setErrorKey(null);
    const { error } = await authClient.requestPasswordReset({
      email,
      redirectTo: RESET_PASSWORD_PATH,
    });
    setPending(false);
    if (error) {
      setErrorKey(authErrorKey(error));
      return;
    }
    // The same answer whether or not the address has an account.
    setSentTo(email);
  }

  if (sentTo) {
    return (
      <p role="status" className="text-sm break-words">
        {t("forgotPassword.sent", { email: sentTo })}
      </p>
    );
  }

  return (
    <form
      action={send}
      onSubmit={(event) => sendByHand(event, send)}
      className="flex flex-col gap-4"
    >
      <FormError message={errorKey ? t(`errors.${errorKey}`) : null} />
      <FormField id="email" label={t("fields.email")} type="email" autoComplete="email" required />
      <Button type="submit" pending={pending}>
        {pending ? t("forgotPassword.pending") : t("forgotPassword.submit")}
      </Button>
    </form>
  );
}
