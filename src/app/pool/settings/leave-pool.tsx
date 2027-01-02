"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { HoldButton } from "@/components/hold-button";
import { authClient } from "@/lib/auth-client";
import { loadPage } from "@/lib/full-page-load";
import { stopNotifications } from "@/lib/phone-notifications";
import { leavePoolAction } from "../actions";

/** An artist only leaves the pool; for everybody else the account goes too. */
export function LeavePool({
  isArtist,
  closes,
  leaves,
}: {
  isArtist: boolean;
  /** The private pools they made, which close for everybody in them (ADR-0012). */
  closes: readonly string[];
  /** Whether they are in private pools of others. */
  leaves: boolean;
}) {
  const t = useTranslations("pool.leave");
  const format = useFormatter();
  const [message, setMessage] = useState<"hint" | "signInAgain" | "failed" | null>(null);
  const [pending, startTransition] = useTransition();
  const kind = isArtist ? "artist" : "listener";

  const leave = () =>
    startTransition(async () => {
      const result = await leavePoolAction().catch(() => null);
      if (!result) return setMessage("failed");
      if (!result.ok) return setMessage("signInAgain");
      // The session went with the account; this clears its cookie.
      if (result.accountDeleted) {
        await Promise.all([authClient.signOut().catch(() => null), stopNotifications()]);
      }
      loadPage(result.accountDeleted ? "/" : "/dashboard");
    });

  return (
    <section aria-labelledby="leave" className="flex max-w-xl flex-col items-start gap-4">
      <h2 id="leave" className="font-pixel text-2xl">
        {t(`${kind}.title`)}
      </h2>
      <p className="text-sm text-muted-foreground">{t(`${kind}.text`)}</p>
      {closes.length > 0 ? (
        <p className="text-sm wrap-anywhere">
          {t("closes", { count: closes.length, names: format.list(closes) })}
        </p>
      ) : null}
      {leaves ? <p className="text-sm">{t("leaves")}</p> : null}
      <HoldButton
        variant="outline"
        pending={pending}
        hint={t("hint")}
        question={t(`${kind}.question`)}
        onShortPress={() => setMessage("hint")}
        onHold={leave}
      >
        {t(`${kind}.button`)}
      </HoldButton>
      <p role="status" className="text-sm empty:hidden">
        {message ? t(message) : null}
      </p>
    </section>
  );
}
