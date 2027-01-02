"use client";

import { useTranslations } from "next-intl";
import { useState, useTransition, type ReactNode } from "react";
import { HoldButton } from "@/components/hold-button";
import { askServer } from "@/components/press-notice";

/** Leaving a pool or closing it: held, because neither can be taken back. */
export function EndButton({
  id,
  title,
  text,
  question,
  action,
  children,
}: {
  id: string;
  title: string;
  text: string;
  question: string;
  /** Leads to another page when it worked. */
  action: () => Promise<boolean>;
  children: ReactNode;
}) {
  const t = useTranslations("pool.takeBack");
  const [message, setMessage] = useState<"hint" | "failed" | null>(null);
  const [pending, startTransition] = useTransition();
  const end = () =>
    startTransition(async () => {
      const result = await askServer(action);
      setMessage(result.reached && result.answer === false ? "failed" : null);
    });
  return (
    <section aria-labelledby={id} className="flex max-w-xl flex-col items-start gap-4">
      <h2 id={id} className="font-pixel text-2xl">
        {title}
      </h2>
      <p className="text-sm text-muted-foreground">{text}</p>
      <HoldButton
        variant="outline"
        pending={pending}
        hint={t("hint")}
        question={question}
        onShortPress={() => setMessage("hint")}
        onHold={end}
      >
        {children}
      </HoldButton>
      <p role="status" className="text-sm empty:hidden">
        {message ? t(message) : null}
      </p>
    </section>
  );
}
