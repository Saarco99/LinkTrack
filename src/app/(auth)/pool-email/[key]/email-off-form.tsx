"use client";

import { useServerAction } from "@/components/use-server-action";
import { useTranslations } from "next-intl";
import { useEffect, useRef } from "react";
import { FormError } from "@/components/form-error";
import { Button } from "@/components/ui/button";
import type { EmailOffState } from "./actions";

export function EmailOffForm({
  action,
}: {
  action: (state: EmailOffState) => Promise<EmailOffState>;
}) {
  const t = useTranslations("pool.emailOff");
  const [state, turnOff, pending] = useServerAction<EmailOffState>(action, { status: "idle" });
  const done = state.status === "done";
  const heading = useRef<HTMLHeadingElement>(null);
  // The button that had the focus is gone; this also makes a screen reader say it.
  useEffect(() => {
    if (done) heading.current?.focus();
  }, [done]);
  return (
    <div className="flex flex-col gap-4">
      <h1 ref={heading} tabIndex={-1} className="font-pixel text-3xl outline-none">
        {t(done ? "doneTitle" : "title")}
      </h1>
      <p>{t(done ? "doneText" : "text")}</p>
      {done ? null : (
        <form action={turnOff} className="flex flex-col gap-4">
          <FormError message={state.status === "error" ? t("error") : null} />
          <Button type="submit" size="lg" className="self-start" pending={pending}>
            {t("confirm")}
          </Button>
        </form>
      )}
    </div>
  );
}
