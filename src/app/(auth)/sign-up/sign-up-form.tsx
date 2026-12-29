"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { FormError } from "@/components/form-error";
import { FormField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { authClient } from "@/lib/auth-client";
import { authErrorKey, type AuthErrorKey } from "@/lib/auth-errors";
import { deviceTimeZone } from "@/lib/device-time-zone";
import { sendByHand } from "@/lib/form";
import { useAskToConfirm } from "../check-inbox";
import { isRefusedEmailAction } from "./actions";

/** `side`: an artist gets a workspace, a listener does not (ADR-0007). */
export function SignUpForm({ side = "artist" }: { side?: "artist" | "listener" }) {
  const t = useTranslations("auth");
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [errorKey, setErrorKey] = useState<AuthErrorKey | null>(null);
  const askToConfirm = useAskToConfirm();

  async function send(form: FormData) {
    const email = String(form.get("email"));
    setPending(true);
    setErrorKey(null);
    // The sign-up refuses it too. Offline, that request gives the answer.
    if (await isRefusedEmailAction(email).catch(() => false)) {
      setErrorKey("disposableEmail");
      setPending(false);
      return;
    }
    const account = {
      name: String(form.get("name")),
      email,
      password: String(form.get("password")),
      // The new account starts in the artist's own zone (signUpTimeZone).
      timeZone: deviceTimeZone(),
      side,
    };
    const { data, error } = await authClient.signUp.email(account);
    if (error) {
      setErrorKey(authErrorKey(error));
      setPending(false);
      return;
    }
    // No session means the instance confirms addresses first. A taken address
    // gets this same answer, so the form never tells who has an account.
    if (!data.token) {
      setPending(false);
      askToConfirm({ email });
      return;
    }
    router.push(side === "listener" ? "/pool" : "/dashboard");
  }

  return (
    <form
      action={send}
      onSubmit={(event) => sendByHand(event, send)}
      className="flex flex-col gap-4"
    >
      <FormError message={errorKey ? t(`errors.${errorKey}`) : null} />
      <FormField
        id="name"
        label={t(side === "listener" ? "fields.listenerName" : "fields.name")}
        autoComplete="name"
        required
      />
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
      <Button type="submit" pending={pending}>
        {pending ? t("signUp.pending") : t("signUp.submit")}
      </Button>
    </form>
  );
}
