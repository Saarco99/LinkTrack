"use client";

import { useTranslations } from "next-intl";
import { useActionState, useEffect, useRef } from "react";
import { FormError } from "@/components/form-error";
import { Button } from "@/components/ui/button";
import type { OptOutState } from "./actions";

const idle: OptOutState = { status: "idle" };

export function OptOutForm({
  artistName,
  action,
}: {
  artistName: string | null;
  action: (state: OptOutState) => Promise<OptOutState>;
}) {
  const t = useTranslations("optOut");
  const [state, formAction, pending] = useActionState(action, idle);

  if (state.status === "done") return <Done />;

  return (
    <form action={formAction} className="flex flex-col gap-4">
      <h1 className="text-2xl font-semibold">
        {artistName ? t("question", { artist: artistName }) : t("questionUnknownSender")}
      </h1>
      <p>{t("explanation")}</p>
      <p className="text-sm text-muted-foreground">{t("privacy")}</p>
      <FormError message={state.status === "error" ? t("error") : null} />
      <Button type="submit" size="lg" className="self-start" disabled={pending}>
        {pending ? t("pending") : t("confirm")}
      </Button>
    </form>
  );
}

function Done() {
  const t = useTranslations("optOut");
  const heading = useRef<HTMLHeadingElement>(null);
  // The button that had focus is gone; moving focus here also makes screen
  // readers announce the result.
  useEffect(() => heading.current?.focus(), []);
  return (
    <div className="flex flex-col gap-4">
      <h1 ref={heading} tabIndex={-1} className="text-2xl font-semibold outline-none">
        {t("doneTitle")}
      </h1>
      <p>{t("doneDescription")}</p>
    </div>
  );
}
