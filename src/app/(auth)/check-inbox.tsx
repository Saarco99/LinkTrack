"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { FormError } from "@/components/form-error";
import { PixelIcon } from "@/components/pixel/icons";
import { Button } from "@/components/ui/button";
import { authClient } from "@/lib/auth-client";
import { authErrorKey, type AuthErrorKey } from "@/lib/auth-errors";

/**
 * Shown instead of the form while an address waits for confirmation. The
 * address stays in memory only, never in the URL.
 */
export function CheckInbox({
  email,
  notice,
  onBack,
}: {
  email: string;
  /** Why this appeared, such as a sign-in before the address was confirmed. */
  notice?: string;
  onBack: () => void;
}) {
  const t = useTranslations("auth");
  const [pending, setPending] = useState(false);
  const [resent, setResent] = useState(false);
  const [errorKey, setErrorKey] = useState<AuthErrorKey | null>(null);

  async function resend() {
    setPending(true);
    setResent(false);
    setErrorKey(null);
    // The server points every confirmation link at the confirmation page.
    const { error } = await authClient.sendVerificationEmail({ email });
    setPending(false);
    if (error) setErrorKey(authErrorKey(error));
    else setResent(true);
  }

  return (
    <section aria-labelledby="check-inbox-heading" className="flex flex-col gap-4">
      <div className="flex items-center gap-3">
        <span
          aria-hidden
          className="grid size-10 place-items-center bg-signal/15 text-xl text-signal"
        >
          <PixelIcon name="mail" />
        </span>
        <h2 id="check-inbox-heading" className="font-pixel text-xl">
          {t("checkInbox.title")}
        </h2>
      </div>
      {notice ? <p className="text-sm">{notice}</p> : null}
      <p className="text-sm break-words">{t("checkInbox.description", { email })}</p>
      <p className="text-sm text-muted-foreground">{t("checkInbox.spam")}</p>
      <FormError message={errorKey ? t(`errors.${errorKey}`) : null} />
      <p role="status" className="text-sm text-success">
        {resent ? t("checkInbox.resent") : null}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" onClick={resend} disabled={pending}>
          {pending ? t("checkInbox.resending") : t("checkInbox.resend")}
        </Button>
        <Button type="button" variant="ghost" onClick={onBack}>
          {t("checkInbox.useAnother")}
        </Button>
      </div>
    </section>
  );
}
