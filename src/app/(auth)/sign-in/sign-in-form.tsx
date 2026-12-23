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
import { CheckInbox } from "../check-inbox";

export function SignInForm() {
  const t = useTranslations("auth");
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [errorKey, setErrorKey] = useState<AuthErrorKey | null>(null);
  const [unconfirmed, setUnconfirmed] = useState<string | null>(null);

  async function send(form: FormData) {
    const email = String(form.get("email"));
    setPending(true);
    setErrorKey(null);
    const { data, error } = await authClient.signIn.email({
      email,
      password: String(form.get("password")),
    });
    if (error) {
      const key = authErrorKey(error);
      // Only the right password gets this answer, and the server has already
      // sent a fresh confirmation link.
      if (key === "emailNotVerified") {
        setPending(false);
        setUnconfirmed(email);
        return;
      }
      setErrorKey(key);
      setPending(false);
      return;
    }
    const needsSecondFactor =
      data !== null && "twoFactorRedirect" in data && data.twoFactorRedirect;
    router.push(needsSecondFactor ? "/two-factor" : "/dashboard");
  }

  if (unconfirmed) {
    return (
      <CheckInbox
        email={unconfirmed}
        notice={t("errors.emailNotVerified")}
        onBack={() => setUnconfirmed(null)}
      />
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
      <FormField
        id="password"
        label={t("fields.password")}
        type="password"
        autoComplete="current-password"
        required
      />
      <Button type="submit" pending={pending}>
        {pending ? t("signIn.pending") : t("signIn.submit")}
      </Button>
    </form>
  );
}
