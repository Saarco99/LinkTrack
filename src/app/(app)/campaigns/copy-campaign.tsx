"use client";

import { reachServer } from "@/lib/reach-server";
import { useServerAction } from "@/components/use-server-action";
import { AlertDialog } from "@base-ui/react/alert-dialog";
import { useTranslations } from "next-intl";
import { useId, useState, useTransition } from "react";
import { PixelEqualizer } from "@/components/pixel/equalizer";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  NativeSelect,
  NativeSelectOptGroup,
  NativeSelectOption,
} from "@/components/ui/native-select";
import { cn } from "@/lib/utils";
import { RERUN_SKIP_REASONS, type CopyRecipients } from "@/server/domain/campaign-rerun";
import { subjectValue } from "@/server/domain/campaign-subject";
import type { FormAction } from "@/lib/form";
import { copyDialogDataAction } from "./actions";
import { trackLabel } from "./labels";
import { idleRunAgainState, type CopyDialogData, type RunAgainState } from "./run-again-state";

/**
 * The dialog's content is replaced while it is open (loading, choices,
 * confirmation), which removes the focused button. Each new title takes the
 * focus, so it stays in the dialog and screen readers hear what changed.
 */
function focusTitle(title: HTMLHeadingElement | null) {
  title?.focus();
}

/**
 * "Use again" with two separate confirmations (maintainer requests, 2026-12-17 and
 * 2026-12-19). The first says what happens and lets the artist pick the track
 * and whether the same people get it; the second makes the copy. The copy is
 * a draft: nothing is sent until the artist approves each message.
 */
export function CopyCampaign({
  action,
  campaignId,
  campaignName,
  labelled = false,
}: {
  /** copyCampaignAction bound to the campaign (see FormAction). */
  action: FormAction<RunAgainState>;
  campaignId: string;
  campaignName: string;
  /** In a list, the button names its campaign for screen readers. */
  labelled?: boolean;
}) {
  const t = useTranslations("campaigns.runAgain");
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<"explain" | "confirm">("explain");
  const [data, setData] = useState<CopyDialogData | "failed" | null>(null);
  const [loading, startLoading] = useTransition();
  const [state, formAction, pending] = useServerAction(action, idleRunAgainState);

  function openChange(next: boolean) {
    setOpen(next);
    if (!next) {
      setStep("explain");
      return;
    }
    // Counted when asked, so the campaign list does not count every campaign.
    startLoading(async () => {
      const result = await reachServer(() => copyDialogDataAction(campaignId));
      setData((result.reached && result.answer) || "failed");
    });
  }

  const close = (
    <div className="flex justify-end">
      <AlertDialog.Close render={<Button variant="outline" />}>{t("cancel")}</AlertDialog.Close>
    </div>
  );

  return (
    <AlertDialog.Root open={open} onOpenChange={openChange}>
      <AlertDialog.Trigger
        render={<Button variant="outline" size="sm" />}
        aria-label={labelled ? t("buttonFor", { name: campaignName }) : undefined}
      >
        {t("button")}
      </AlertDialog.Trigger>
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className="fixed inset-0 bg-black/70 motion-safe:animate-in motion-safe:fade-in" />
        <AlertDialog.Popup className="animate-rise fixed inset-x-4 top-1/2 mx-auto flex max-h-[calc(100dvh-2rem)] max-w-lg -translate-y-1/2 flex-col gap-4 overflow-y-auto pixel-box border bg-card p-5 text-card-foreground">
          {loading || data === null ? (
            <>
              <AlertDialog.Title className="font-pixel text-xl">{t("title")}</AlertDialog.Title>
              <AlertDialog.Description role="status" className="text-sm text-muted-foreground">
                <span className="animate-late flex items-center gap-3">
                  <PixelEqualizer className="h-5" />
                  {t("loading")}
                </span>
              </AlertDialog.Description>
              {close}
            </>
          ) : data === "failed" ? (
            <>
              <AlertDialog.Title
                ref={focusTitle}
                tabIndex={-1}
                className="font-pixel text-xl outline-none"
              >
                {t("title")}
              </AlertDialog.Title>
              <AlertDialog.Description role="alert" className="text-sm text-destructive">
                {t("loadFailed")}
              </AlertDialog.Description>
              {close}
            </>
          ) : (
            <CopySteps
              data={data}
              campaignName={campaignName}
              step={step}
              onContinue={() => setStep("confirm")}
              formAction={formAction}
              pending={pending}
              error={state.status === "error" ? t(`errors.${state.reason}`) : null}
            />
          )}
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}

function CopySteps({
  data,
  campaignName,
  step,
  onContinue,
  formAction,
  pending,
  error,
}: {
  data: CopyDialogData;
  campaignName: string;
  step: "explain" | "confirm";
  onContinue: () => void;
  formAction: (formData: FormData) => void;
  pending: boolean;
  error: string | null;
}) {
  const t = useTranslations("campaigns.runAgain");
  const trackFieldId = useId();
  const { preview, tracks, releases } = data;
  const original = subjectValue(preview.subject);
  const originalOffered =
    !preview.subjectArchived &&
    (preview.subject.releaseId === undefined
      ? tracks.some((choice) => choice.id === preview.subject.trackId)
      : releases.some((choice) => choice.id === preview.subject.releaseId));
  const isRelease = preview.subject.releaseId !== undefined;
  const [subject, setSubject] = useState(originalOffered ? original : "");
  const nobodyLeft = preview.carried === 0;
  const [recipients, setRecipients] = useState<CopyRecipients>(nobodyLeft ? "new" : "same");
  const sameSubject = subject === original;
  const same = recipients === "same";
  const skipped = RERUN_SKIP_REASONS.filter((reason) => preview.skipped[reason] > 0);

  if (step === "confirm") {
    return (
      <form action={formAction} className="flex flex-col gap-4">
        <input type="hidden" name="trackId" value={subject} />
        <input type="hidden" name="recipients" value={recipients} />
        <AlertDialog.Title
          ref={focusTitle}
          tabIndex={-1}
          className="font-pixel text-xl outline-none"
        >
          {t("confirmTitle")}
        </AlertDialog.Title>
        <AlertDialog.Description className="border-2 border-destructive bg-destructive/10 p-3 text-sm font-medium">
          {same
            ? t("confirmText", { name: campaignName, count: preview.people })
            : t("confirmTextNew", { name: campaignName })}
        </AlertDialog.Description>
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
        {/* The confirm button sits where "Continue" was not, so a double
            tap on the first step never makes the copy. */}
        <div className="flex flex-wrap justify-start gap-2">
          <Button type="submit" pending={pending}>
            {pending ? t("making") : t("confirm")}
          </Button>
          <AlertDialog.Close render={<Button variant="outline" />}>{t("cancel")}</AlertDialog.Close>
        </div>
      </form>
    );
  }

  return (
    <>
      <AlertDialog.Title ref={focusTitle} tabIndex={-1} className="font-pixel text-xl outline-none">
        {t("title")}
      </AlertDialog.Title>
      <AlertDialog.Description className="text-sm">
        {t("whatHappens", { name: campaignName })}
      </AlertDialog.Description>

      <div className="flex flex-col gap-2">
        <Label htmlFor={trackFieldId}>{t(releases.length > 0 ? "trackOrRelease" : "track")}</Label>
        {tracks.length + releases.length === 0 ? (
          <p className="text-sm text-destructive">{t("noTracks")}</p>
        ) : (
          <NativeSelect
            id={trackFieldId}
            className="w-full"
            value={subject}
            onChange={(event) => setSubject(event.target.value)}
          >
            {originalOffered ? null : (
              <NativeSelectOption value="" disabled>
                {t("pickTrack")}
              </NativeSelectOption>
            )}
            {tracks.map((choice) => (
              <NativeSelectOption key={choice.id} value={choice.id}>
                {trackLabel(choice.title, choice.version)}
              </NativeSelectOption>
            ))}
            {releases.length > 0 ? (
              <NativeSelectOptGroup label={t("releases")}>
                {releases.map((choice) => (
                  <NativeSelectOption
                    key={choice.id}
                    value={subjectValue({ releaseId: choice.id })}
                  >
                    {choice.title}
                  </NativeSelectOption>
                ))}
              </NativeSelectOptGroup>
            ) : null}
          </NativeSelect>
        )}
        {preview.subjectArchived ? (
          <p className="text-xs text-muted-foreground">
            {t(isRelease ? "releaseArchived" : "trackArchived")}
          </p>
        ) : null}
      </div>

      <fieldset className="flex min-w-0 flex-col gap-2">
        <legend className="mb-2 text-sm font-medium">{t("who")}</legend>
        {(["same", "new"] as const).map((option) => {
          const disabled = option === "same" && nobodyLeft;
          return (
            <label
              key={option}
              className={cn(
                "flex items-center gap-2 border px-3 py-2 text-sm",
                disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer",
                recipients === option ? "border-primary bg-primary/10" : "border-border",
              )}
            >
              <input
                type="radio"
                name="copy-recipients"
                value={option}
                checked={recipients === option}
                disabled={disabled}
                onChange={() => setRecipients(option)}
                className="accent-primary"
              />
              {option === "same" ? t("same", { count: preview.people }) : t("new")}
            </label>
          );
        })}
        {nobodyLeft ? <p className="text-xs text-muted-foreground">{t("nobodyLeft")}</p> : null}
      </fieldset>

      <div className="flex flex-col gap-2 border-2 border-signal bg-signal/10 p-3 text-sm">
        {same && sameSubject && preview.alreadyReceived > 0 ? (
          <p className="font-medium text-signal">
            {t(isRelease ? "alreadyReceivedRelease" : "alreadyReceived", {
              count: preview.alreadyReceived,
            })}
          </p>
        ) : null}
        {same && !sameSubject && subject !== "" ? (
          <p className="font-medium">{t(releases.length > 0 ? "otherSubject" : "otherTrack")}</p>
        ) : null}
        {same && skipped.length > 0 ? (
          <ul className="flex list-disc flex-col gap-1 ps-5">
            {skipped.map((reason) => (
              <li key={reason}>{t(`skipped.${reason}`, { count: preview.skipped[reason] })}</li>
            ))}
          </ul>
        ) : null}
        <p className="font-medium">
          {same ? t("nothingSent", { count: preview.carried }) : t("nothingSentNew")}
        </p>
      </div>

      <div className="flex flex-wrap justify-end gap-2">
        <AlertDialog.Close render={<Button variant="outline" />}>{t("cancel")}</AlertDialog.Close>
        <Button type="button" variant="secondary" disabled={subject === ""} onClick={onContinue}>
          {t("continue")}
        </Button>
      </div>
    </>
  );
}
