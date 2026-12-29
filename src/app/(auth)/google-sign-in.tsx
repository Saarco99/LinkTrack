"use client";

import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { FormError } from "@/components/form-error";
import { Button } from "@/components/ui/button";
import { authClient } from "@/lib/auth-client";
import { authErrorKey, type AuthErrorKey } from "@/lib/auth-errors";
import { deviceTimeZone } from "@/lib/device-time-zone";

/**
 * "Continue with Google". Google sends the person back to LinkTrack; a
 * refusal (closed sign-up, an account that needs its code) comes back as
 * `?error=` on the sign-in page and is shown here.
 */
export function GoogleSignIn({ side = "artist" }: { side?: "artist" | "listener" | undefined }) {
  const t = useTranslations("auth");
  const returned = useSearchParams().get("error");
  const [pending, setPending] = useState(false);
  const [errorKey, setErrorKey] = useState<AuthErrorKey | null>(
    returned ? authErrorKey({ code: returned }) : null,
  );

  async function onClick() {
    setPending(true);
    setErrorKey(null);
    const home = side === "listener" ? "/pool" : "/dashboard";
    const { error } = await authClient.signIn.social({
      provider: "google",
      callbackURL: home,
      newUserCallbackURL: home,
      errorCallbackURL: "/sign-in",
      // Kept by LinkTrack, not sent to Google: what a new account starts as.
      additionalData: { timeZone: deviceTimeZone(), side },
    });
    // On success the browser is already on its way to Google.
    if (error) {
      setErrorKey(authErrorKey(error));
      setPending(false);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <FormError message={errorKey ? t(`errors.${errorKey}`) : null} />
      <Button type="button" variant="outline" onClick={onClick} pending={pending}>
        {pending ? t("google.pending") : t("google.continue")}
      </Button>
      <p className="text-center text-xs text-muted-foreground">{t("google.or")}</p>
    </div>
  );
}
