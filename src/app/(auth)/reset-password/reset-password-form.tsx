"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useState, type FormEvent } from "react";
import { FormError } from "@/components/form-error";
import { FormField } from "@/components/form-field";
import { Button, buttonVariants } from "@/components/ui/button";
import { authClient } from "@/lib/auth-client";
import { authErrorKey } from "@/lib/auth-errors";
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from "@/lib/password-limits";

type Problem = "mismatch" | ReturnType<typeof authErrorKey>;

export function ResetPasswordForm({ token }: { token: string }) {
  const t = useTranslations("auth");
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [done, setDone] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const newPassword = String(form.get("newPassword"));
    if (newPassword !== String(form.get("confirmPassword"))) {
      setProblem("mismatch");
      return;
    }
    setPending(true);
    setProblem(null);
    const { error } = await authClient.resetPassword({ newPassword, token });
    setPending(false);
    if (error) setProblem(authErrorKey(error));
    else setDone(true);
  }

  if (done) {
    return (
      <div className="flex flex-col gap-4">
        <p role="status" className="text-sm">
          {t("resetPassword.done")}
        </p>
        <Link href="/sign-in" className={buttonVariants()}>
          {t("resetPassword.signIn")}
        </Link>
      </div>
    );
  }

  if (problem === "invalidToken") return <ExpiredLink />;

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      <FormError
        message={
          problem === null
            ? null
            : problem === "mismatch"
              ? t("resetPassword.mismatch")
              : t(`errors.${problem}`)
        }
      />
      <FormField
        id="newPassword"
        label={t("resetPassword.newPassword")}
        hint={t("fields.passwordHint")}
        type="password"
        autoComplete="new-password"
        minLength={PASSWORD_MIN_LENGTH}
        maxLength={PASSWORD_MAX_LENGTH}
        required
      />
      <FormField
        id="confirmPassword"
        label={t("resetPassword.confirmPassword")}
        type="password"
        autoComplete="new-password"
        minLength={PASSWORD_MIN_LENGTH}
        maxLength={PASSWORD_MAX_LENGTH}
        required
      />
      <Button type="submit" disabled={pending}>
        {pending ? t("resetPassword.pending") : t("resetPassword.submit")}
      </Button>
    </form>
  );
}

export function ExpiredLink() {
  const t = useTranslations("auth");
  return (
    <div className="flex flex-col gap-4">
      <FormError message={t("errors.invalidToken")} />
      <Link href="/forgot-password" className={buttonVariants({ variant: "outline" })}>
        {t("resetPassword.requestNew")}
      </Link>
    </div>
  );
}
