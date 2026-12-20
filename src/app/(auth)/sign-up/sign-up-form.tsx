"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState, type FormEvent } from "react";
import { FormError } from "@/components/form-error";
import { FormField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { authClient } from "@/lib/auth-client";
import { authErrorKey, type AuthErrorKey } from "@/lib/auth-errors";
import { CheckInbox } from "../check-inbox";
import { isRefusedEmailAction } from "./actions";

export function SignUpForm() {
  const t = useTranslations("auth");
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [errorKey, setErrorKey] = useState<AuthErrorKey | null>(null);
  const [awaiting, setAwaiting] = useState<string | null>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const email = String(form.get("email"));
    setPending(true);
    setErrorKey(null);
    // The sign-up refuses it too. Offline, that request gives the answer.
    if (await isRefusedEmailAction(email).catch(() => false)) {
      setErrorKey("disposableEmail");
      setPending(false);
      return;
    }
    const { data, error } = await authClient.signUp.email({
      name: String(form.get("name")),
      email,
      password: String(form.get("password")),
    });
    if (error) {
      setErrorKey(authErrorKey(error));
      setPending(false);
      return;
    }
    // No session means the instance confirms addresses first. A taken address
    // gets this same answer, so the form never tells who has an account.
    if (!data.token) {
      setPending(false);
      setAwaiting(email);
      return;
    }
    router.push("/dashboard");
  }

  if (awaiting) return <CheckInbox email={awaiting} onBack={() => setAwaiting(null)} />;

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      <FormError message={errorKey ? t(`errors.${errorKey}`) : null} />
      <FormField id="name" label={t("fields.name")} autoComplete="name" required />
      <FormField id="email" label={t("fields.email")} type="email" autoComplete="email" required />
      <FormField
        id="password"
        label={t("fields.password")}
        hint={t("fields.passwordHint")}
        type="password"
        autoComplete="new-password"
        minLength={12}
        maxLength={128}
        required
      />
      <Button type="submit" disabled={pending}>
        {pending ? t("signUp.pending") : t("signUp.submit")}
      </Button>
    </form>
  );
}
