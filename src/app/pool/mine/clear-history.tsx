"use client";

import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { HoldButton } from "@/components/hold-button";
import { clearHistoryAction } from "../actions";

export function ClearHistory() {
  const t = useTranslations("pool.clear");
  const [message, setMessage] = useState<"hint" | "failed" | null>(null);
  const [pending, startTransition] = useTransition();
  return (
    <div className="flex flex-col items-start gap-3">
      <p className="text-sm text-muted-foreground">{t("text")}</p>
      <HoldButton
        variant="outline"
        pending={pending}
        hint={t("hint")}
        question={t("question")}
        onShortPress={() => setMessage("hint")}
        onHold={() =>
          startTransition(async () => {
            // The list and this button go when it worked.
            await clearHistoryAction().catch(() => setMessage("failed"));
          })
        }
      >
        {t("button")}
      </HoldButton>
      <p role="status" className="text-sm empty:hidden">
        {message ? t(message) : null}
      </p>
    </div>
  );
}
