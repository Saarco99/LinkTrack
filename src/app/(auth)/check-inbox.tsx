"use client";

import { useTranslations } from "next-intl";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { FormError } from "@/components/form-error";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { authClient } from "@/lib/auth-client";
import { authErrorKey, type AuthErrorKey } from "@/lib/auth-errors";

interface Unconfirmed {
  email: string;
  /** Why this appeared, such as a sign-in before the address was confirmed. */
  notice?: string;
}

const AskToConfirm = createContext<((unconfirmed: Unconfirmed) => void) | null>(null);

/** Lets a form inside `CheckInboxInstead` swap the whole card for "Check your inbox". */
export function useAskToConfirm(): (unconfirmed: Unconfirmed) => void {
  const ask = useContext(AskToConfirm);
  if (!ask) throw new Error("useAskToConfirm needs a CheckInboxInstead around it");
  return ask;
}

/**
 * Shows its card, or "Check your inbox" in its place while an address waits
 * for confirmation: the form's title and "Already have an account?" do not fit
 * there. The address stays in memory only, never in the URL.
 */
export function CheckInboxInstead({
  title,
  children,
}: {
  /** A focusable page title, made on the server, which has the taglines. */
  title: ReactNode;
  children: ReactNode;
}) {
  const [unconfirmed, setUnconfirmed] = useState<Unconfirmed | null>(null);
  const titleRef = useRef<HTMLDivElement>(null);
  // The button that was pressed is gone, and with it the focus.
  useEffect(() => {
    if (unconfirmed) titleRef.current?.querySelector("h1")?.focus();
  }, [unconfirmed]);
  if (unconfirmed) {
    return (
      <Card>
        <CardHeader>
          <CardTitle ref={titleRef}>{title}</CardTitle>
        </CardHeader>
        <CardContent>
          <CheckInbox {...unconfirmed} onBack={() => setUnconfirmed(null)} />
        </CardContent>
      </Card>
    );
  }
  return <AskToConfirm value={setUnconfirmed}>{children}</AskToConfirm>;
}

function CheckInbox({ email, notice, onBack }: Unconfirmed & { onBack: () => void }) {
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
    <div className="flex flex-col gap-4">
      {notice ? <p className="text-sm">{notice}</p> : null}
      <p className="text-sm break-words">{t("checkInbox.description", { email })}</p>
      <p className="text-sm text-muted-foreground">{t("checkInbox.spam")}</p>
      <FormError message={errorKey ? t(`errors.${errorKey}`) : null} />
      <p role="status" className="text-sm text-success">
        {resent ? t("checkInbox.resent") : null}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" onClick={resend} pending={pending}>
          {pending ? t("checkInbox.resending") : t("checkInbox.resend")}
        </Button>
        <Button type="button" variant="ghost" onClick={onBack}>
          {t("checkInbox.useAnother")}
        </Button>
      </div>
    </div>
  );
}
