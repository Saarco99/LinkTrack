"use client";

import { AlertDialog } from "@base-ui/react/alert-dialog";
import { useTranslations } from "next-intl";
import { useActionState, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { RERUN_SKIP_REASONS } from "@/server/domain/campaign-rerun";
import type { RerunPreview } from "@/server/services/campaign-rerun";
import { runCampaignAgainAction } from "../actions";
import { idleRunAgainState } from "../run-again-state";

/**
 * "Run again" with two separate confirmations (maintainer request,
 * 2026-12-17). The first says what happens, the second makes the copy. The
 * copy is a draft: nothing is sent until the artist approves each message.
 */
export function RunAgain({
  campaignId,
  campaignName,
  preview,
}: {
  campaignId: string;
  campaignName: string;
  preview: RerunPreview;
}) {
  const t = useTranslations("campaigns.runAgain");
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<"explain" | "confirm">("explain");
  const [state, formAction, pending] = useActionState(
    runCampaignAgainAction.bind(null, campaignId),
    idleRunAgainState,
  );
  const confirmTitle = useRef<HTMLHeadingElement>(null);

  // The second step replaces the first inside the open dialog: say so to
  // screen readers by moving focus to its title.
  useEffect(() => {
    if (open && step === "confirm") confirmTitle.current?.focus();
  }, [open, step]);

  const skipped = RERUN_SKIP_REASONS.filter((reason) => preview.skipped[reason] > 0);
  const nobodyLeft = preview.carried === 0;

  return (
    <AlertDialog.Root
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setStep("explain");
      }}
    >
      <AlertDialog.Trigger render={<Button variant="outline" size="sm" />}>
        {t("button")}
      </AlertDialog.Trigger>
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className="fixed inset-0 bg-black/70" />
        <AlertDialog.Popup className="fixed inset-x-4 top-1/2 mx-auto flex max-h-[calc(100dvh-2rem)] max-w-lg -translate-y-1/2 flex-col gap-4 overflow-y-auto pixel-box border bg-card p-5 text-card-foreground">
          {step === "explain" ? (
            <>
              <AlertDialog.Title className="font-pixel text-xl">{t("title")}</AlertDialog.Title>
              <AlertDialog.Description
                render={<div />}
                className="flex flex-col gap-2 border-2 border-signal bg-signal/10 p-3 text-sm"
              >
                <p className="font-medium">{t("whatHappens", { name: campaignName })}</p>
                {preview.alreadyReceived > 0 ? (
                  <p className="font-medium text-signal">
                    {t("alreadyReceived", { count: preview.alreadyReceived })}
                  </p>
                ) : null}
                {skipped.length > 0 ? (
                  <ul className="flex list-disc flex-col gap-1 ps-5">
                    {skipped.map((reason) => (
                      <li key={reason}>
                        {t(`skipped.${reason}`, { count: preview.skipped[reason] })}
                      </li>
                    ))}
                  </ul>
                ) : null}
                <p className="font-medium">
                  {nobodyLeft ? t("nobodyLeft") : t("nothingSent", { count: preview.carried })}
                </p>
              </AlertDialog.Description>
              <div className="flex flex-wrap justify-end gap-2">
                <AlertDialog.Close render={<Button variant="outline" />}>
                  {t("cancel")}
                </AlertDialog.Close>
                {nobodyLeft ? null : (
                  <Button type="button" variant="secondary" onClick={() => setStep("confirm")}>
                    {t("continue")}
                  </Button>
                )}
              </div>
            </>
          ) : (
            <form action={formAction} className="flex flex-col gap-4">
              <AlertDialog.Title
                ref={confirmTitle}
                tabIndex={-1}
                className="font-pixel text-xl outline-none"
              >
                {t("confirmTitle")}
              </AlertDialog.Title>
              <AlertDialog.Description className="border-2 border-destructive bg-destructive/10 p-3 text-sm font-medium">
                {t("confirmText", { name: campaignName, count: preview.carried })}
              </AlertDialog.Description>
              {state.status === "error" ? (
                <p role="alert" className="text-sm text-destructive">
                  {t(`errors.${state.reason}`)}
                </p>
              ) : null}
              {/* The confirm button sits where "Continue" was not, so a double
                  tap on the first step never makes the copy. */}
              <div className="flex flex-wrap justify-start gap-2">
                <Button type="submit" disabled={pending}>
                  {pending ? t("making") : t("confirm")}
                </Button>
                <AlertDialog.Close render={<Button variant="outline" />}>
                  {t("cancel")}
                </AlertDialog.Close>
              </div>
            </form>
          )}
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
