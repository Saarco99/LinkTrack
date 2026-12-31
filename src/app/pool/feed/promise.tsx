"use client";

import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { agreeToPromiseAction } from "../actions";

/** What a listener agrees to once, before the first full track or the first download. */
export function Promised({ onAgreed }: { onAgreed: () => void }) {
  const t = useTranslations("pool.feed.full.promise");
  const [failed, setFailed] = useState(false);
  const [saving, startSaving] = useTransition();
  const agree = () =>
    startSaving(async () => {
      const saved = await agreeToPromiseAction().catch(() => false);
      setFailed(!saved);
      if (saved) onAgreed();
    });
  return (
    <>
      <p>{t("why")}</p>
      <p className="border-s-4 border-primary bg-background p-4 text-lg">{t("words")}</p>
      <Button type="button" onClick={agree} disabled={saving} className="self-start">
        {t("agree")}
      </Button>
      <p role="alert" className="text-sm text-destructive empty:hidden">
        {failed ? t("failed") : null}
      </p>
      <p className="text-sm text-muted-foreground">{t("once")}</p>
    </>
  );
}
