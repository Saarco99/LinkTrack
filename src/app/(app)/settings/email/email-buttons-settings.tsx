"use client";

import { useServerAction } from "@/components/use-server-action";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useEffect, useRef } from "react";
import { PersonalCopyNote } from "@/components/plans/personal-copy-note";
import { Button, buttonVariants } from "@/components/ui/button";
import { saveEmailButtonsAction, type EmailButtonsState } from "./actions";

const idleState: EmailButtonsState = { status: "idle" };

/** The optional HTML part of emails (Pro), with what it costs in deliverability. */
export function EmailButtonsSettings({
  on,
  planName,
  personalCopy,
}: {
  on: boolean;
  planName: string;
  /** No plans on this copy: the extras are on linktrack.app (ADR 0005). */
  personalCopy: boolean;
}) {
  const t = useTranslations("emailAccount.buttons");
  const [state, saveAction, saving] = useServerAction(saveEmailButtonsAction, idleState);
  const planNeeded = state.status === "error";
  const planNote = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (planNeeded) planNote.current?.focus();
  }, [planNeeded]);
  return (
    <section
      aria-labelledby="email-buttons-heading"
      className="pixel-box flex max-w-xl flex-col gap-4 border bg-card p-5"
    >
      <div className="flex flex-col gap-1">
        <h2 id="email-buttons-heading" className="font-pixel text-xl">
          {t("title")}
        </h2>
        <p className="text-sm text-muted-foreground">{t("description")}</p>
        <p className="text-sm">{on ? t("on") : t("off")}</p>
      </div>
      <p className="text-sm text-muted-foreground">{t("warning")}</p>
      <form action={saveAction} className="flex flex-col items-start gap-2">
        <input type="hidden" name="buttons" value={on ? "off" : "on"} />
        <Button type="submit" variant={on ? "secondary" : "default"} pending={saving}>
          {on ? t("turnOff") : t("turnOn")}
        </Button>
      </form>
      {planNeeded ? (
        <div
          ref={planNote}
          tabIndex={-1}
          role="group"
          aria-labelledby="email-buttons-plan-title"
          className="flex flex-col gap-3 border-t pt-4 outline-none"
        >
          {personalCopy ? (
            <PersonalCopyNote
              titleId="email-buttons-plan-title"
              heading="h3"
              headingClassName="font-pixel text-lg"
            />
          ) : (
            <>
              <h3 id="email-buttons-plan-title" className="font-pixel text-lg">
                {t("plan.title", { plan: planName })}
              </h3>
              <p className="text-sm">{t("plan.body", { plan: planName })}</p>
              <Link
                href="/settings/plan"
                className={buttonVariants({ variant: "outline", className: "self-start" })}
              >
                {t("plan.link")}
              </Link>
            </>
          )}
        </div>
      ) : null}
    </section>
  );
}
