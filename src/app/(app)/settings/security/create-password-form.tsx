"use client";

import { useServerAction } from "@/components/use-server-action";
import { useTranslations } from "next-intl";
import { FormError } from "@/components/form-error";
import { FormField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { FormAction } from "@/lib/form";
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from "@/lib/password-limits";
import type { CreatePasswordState } from "@/server/services/create-password";

/** For accounts made with Google: two-factor sign-in needs a password too. */
export function CreatePasswordForm({
  email,
  action: create,
}: {
  email: string;
  action: FormAction<CreatePasswordState>;
}) {
  const t = useTranslations();
  const [state, action, pending] = useServerAction(create, { problem: null });
  return (
    <Card className="max-w-xl">
      <CardHeader>
        <CardTitle>
          <h2>{t("security.createPassword.heading")}</h2>
        </CardTitle>
        <CardDescription>{t("security.createPassword.description", { email })}</CardDescription>
      </CardHeader>
      <CardContent>
        <form action={action} className="flex flex-col gap-4">
          <FormError
            message={state.problem ? t(`security.createPassword.errors.${state.problem}`) : null}
          />
          {/* Tells a password manager which account this password belongs to. */}
          <input type="email" name="email" value={email} autoComplete="username" readOnly hidden />
          <FormField
            id="newPassword"
            label={t("auth.resetPassword.newPassword")}
            hint={t("auth.fields.passwordHint")}
            type="password"
            autoComplete="new-password"
            minLength={PASSWORD_MIN_LENGTH}
            maxLength={PASSWORD_MAX_LENGTH}
            required
          />
          <FormField
            id="confirmPassword"
            label={t("auth.resetPassword.confirmPassword")}
            type="password"
            autoComplete="new-password"
            minLength={PASSWORD_MIN_LENGTH}
            maxLength={PASSWORD_MAX_LENGTH}
            required
          />
          <Button type="submit" pending={pending}>
            {pending ? t("security.createPassword.pending") : t("security.createPassword.submit")}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
