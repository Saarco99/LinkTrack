"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { FormError } from "@/components/form-error";
import { Button } from "@/components/ui/button";
import { authClient } from "@/lib/auth-client";
import { authErrorKey, type AuthErrorKey } from "@/lib/auth-errors";
import { RESET_PASSWORD_PATH } from "@/lib/auth-paths";

/**
 * The way out for someone asked for a password they do not know, such as an
 * artist who always uses the Google button. A signed-in browser alone must not
 * replace a password, so the link goes to the account's own inbox.
 */
export function EmailPasswordLink({ email }: { email: string }) {
  const t = useTranslations();
  const [pending, setPending] = useState(false);
  const [sent, setSent] = useState(false);
  const [errorKey, setErrorKey] = useState<AuthErrorKey | null>(null);

  async function send() {
    setPending(true);
    setErrorKey(null);
    const { error } = await authClient.requestPasswordReset({
      email,
      redirectTo: RESET_PASSWORD_PATH,
    });
    setPending(false);
    if (error) setErrorKey(authErrorKey(error));
    else setSent(true);
  }

  if (sent) {
    return (
      <p role="status" className="border-t pt-4 text-sm break-words">
        {t("security.unknownPassword.sent", { email })}
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-3 border-t pt-4">
      <p className="text-sm text-muted-foreground">{t("security.unknownPassword.prompt")}</p>
      <FormError message={errorKey ? t(`auth.errors.${errorKey}`) : null} />
      <Button
        type="button"
        variant="outline"
        className="h-auto min-h-9 whitespace-normal"
        disabled={pending}
        onClick={send}
      >
        {pending ? t("security.unknownPassword.sending") : t("security.unknownPassword.send")}
      </Button>
    </div>
  );
}
