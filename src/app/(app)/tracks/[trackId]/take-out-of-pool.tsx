"use client";

import { askServer } from "@/components/press-notice";
import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { HoldButton } from "@/components/hold-button";

/** Held, not pressed: the track cannot go in again for 30 days. */
export function TakeOutOfPool({ action }: { action: () => Promise<void> }) {
  const t = useTranslations("tracks.pool");
  const [letGo, setLetGo] = useState(false);
  const [pending, startTransition] = useTransition();
  return (
    <>
      <HoldButton
        variant="outline"
        pending={pending}
        hint={t("takeOutHint")}
        question={t("takeOutQuestion")}
        onHoldStart={() => setLetGo(false)}
        onShortPress={() => setLetGo(true)}
        onHold={() => startTransition(async () => void (await askServer(action)))}
      >
        {t("takeOut")}
      </HoldButton>
      <p role="status" className="w-full text-sm empty:hidden">
        {letGo ? t("takeOutHint") : null}
      </p>
    </>
  );
}
