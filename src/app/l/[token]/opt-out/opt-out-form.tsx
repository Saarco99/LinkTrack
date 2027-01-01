"use client";

import { useServerAction } from "@/components/use-server-action";
import { useTranslations } from "next-intl";
import { useEffect, useRef } from "react";
import { FormError } from "@/components/form-error";
import { Button } from "@/components/ui/button";
import type { OptOutState } from "./actions";

const idle: OptOutState = { status: "idle" };

export function OptOutForm({
  artistName,
  action,
  backHref,
}: {
  artistName: string | null;
  action: (state: OptOutState) => Promise<OptOutState>;
  /** The page they came from; null when it is closed. */
  backHref: string | null;
}) {
  const t = useTranslations("optOut");
  const [state, formAction, pending] = useServerAction(action, idle);

  if (state.status === "done") return <Done backHref={backHref} />;

  return (
    <form action={formAction} className="flex flex-col gap-4">
      <h1 className="font-pixel text-4xl">
        {artistName ? t("question", { artist: artistName }) : t("questionUnknownSender")}
      </h1>
      <p>{t("explanation")}</p>
      <p className="text-sm text-muted-foreground">{t("privacy")}</p>
      <FormError message={state.status === "error" ? t("error") : null} />
      <Button type="submit" size="lg" className="self-start" pending={pending}>
        {pending ? t("pending") : t("confirm")}
      </Button>
    </form>
  );
}

function Done({ backHref }: { backHref: string | null }) {
  const t = useTranslations("optOut");
  const heading = useRef<HTMLHeadingElement>(null);
  // The button that had focus is gone; moving focus here also makes screen
  // readers announce the result.
  useEffect(() => heading.current?.focus(), []);
  return (
    <div className="flex flex-col gap-4">
      <h1 ref={heading} tabIndex={-1} className="font-pixel text-3xl outline-none">
        {t("doneTitle")}
      </h1>
      <p>{t("doneDescription")}</p>
      {backHref ? (
        <a href={backHref} className="self-start underline underline-offset-4">
          {t("back")}
        </a>
      ) : null}
    </div>
  );
}
