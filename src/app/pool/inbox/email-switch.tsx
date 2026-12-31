"use client";

import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { setInboxEmailAction } from "./actions";

/** Turns the daily email about waiting messages on or off. */
export function EmailSwitch({ isOn }: { isOn: boolean }) {
  const t = useTranslations("pool.inboxEmail");
  const [on, setOn] = useState(isOn);
  const [answer, setAnswer] = useState<"saved" | "failed" | null>(null);
  const [pending, startTransition] = useTransition();
  return (
    <section
      aria-labelledby="inbox-email"
      className="flex max-w-xl flex-col items-start gap-3 border-t pt-6"
    >
      <h2 id="inbox-email" className="font-pixel text-xl">
        {t("title")}
      </h2>
      <p className="text-sm text-muted-foreground">{t("text")}</p>
      <Button
        type="button"
        variant="outline"
        aria-busy={pending || undefined}
        onClick={() => {
          if (pending) return;
          startTransition(async () => {
            const now = await setInboxEmailAction(!on).catch(() => null);
            if (now !== null) setOn(now);
            setAnswer(now === null ? "failed" : "saved");
          });
        }}
      >
        {t(on ? "turnOff" : "turnOn")}
      </Button>
      <p role="status" className="text-sm">
        {answer === "failed" ? t("failed") : t(on ? "isOn" : "isOff")}
      </p>
    </section>
  );
}
