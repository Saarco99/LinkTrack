"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useActionState, useEffect, useRef, useState } from "react";
import { FormError } from "@/components/form-error";
import { CheckboxField, FormField, SelectField, type SelectOption } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { useErrorText } from "@/components/use-error-text";
import { idleFormState } from "@/lib/form";
import { campaignLimits } from "@/server/domain/campaigns";
import { createCampaignAction } from "../actions";
import { playLimitOptions } from "../play-limit-options";
import { StepBar, stepButtonClass } from "../step-bar";

const DEFAULT_EXPIRY_DAYS = "30";

export function CampaignSettingsForm({
  list,
  tracks,
  releases,
  silent,
  selected,
  accounts,
}: {
  tracks: SelectOption[];
  releases: SelectOption[];
  /** The options above that have nothing to play yet. */
  silent: readonly string[];
  /** Picked on the release's own page. */
  selected: string | null;
  accounts: SelectOption[];
  /** Started from this contact list's page. */
  list: string | null;
}) {
  const t = useTranslations("campaigns.settings");
  const errorText = useErrorText();
  const [state, formAction, pending] = useActionState(createCampaignAction, idleFormState);
  const failed = state.status === "error" ? state : null;
  const value = (name: string, fallback: string) => failed?.values[name] ?? fallback;
  const error = (name: string) => errorText(failed?.fieldErrors[name]);
  const firstSubject = value("trackId", selected ?? tracks[0]?.value ?? "");
  const [subject, setSubject] = useState(firstSubject);

  // The button stays in view while the form scrolls, so the field that needs
  // a change is brought into view.
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state.status === "error") {
      form.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus();
    }
  }, [state]);

  return (
    <form ref={form} action={formAction} className="flex flex-col gap-8" noValidate>
      <div className="flex max-w-xl flex-col gap-5">
        <FormError message={errorText(failed?.formError) ?? null} />
        {/* First, so following the link loses nothing typed below. */}
        {accounts.length === 0 ? (
          <div className="flex flex-col items-start gap-1 border-s-2 border-signal ps-3 text-sm">
            <p>{t("noAccount")}</p>
            <Link href="/settings/email" className="underline underline-offset-4">
              {t("addAccount")}
            </Link>
          </div>
        ) : null}
        {list ? (
          <p className="text-sm text-muted-foreground">
            <input type="hidden" name="list" value={list} />
            {t("fromList", { list })}
          </p>
        ) : null}
        <FormField
          id="name"
          label={t("name")}
          hint={t("nameHint")}
          defaultValue={value("name", "")}
          maxLength={campaignLimits.name}
          required
          error={error("name")}
        />
        <SelectField
          id="trackId"
          label={t(releases.length > 0 ? "trackOrRelease" : "track")}
          hint={releases.length > 0 ? t("trackOrReleaseHint") : undefined}
          defaultValue={firstSubject}
          onChange={(event) => setSubject(event.target.value)}
          {...(releases.length > 0
            ? {
                groups: [
                  { label: t("tracksGroup"), options: tracks },
                  { label: t("releasesGroup"), options: releases },
                ],
              }
            : { options: tracks })}
          error={error("trackId")}
        />
        {/* A phone cuts the note in a long option off, so it is said here too. */}
        <p role="status" className="-mt-3 text-sm text-signal empty:hidden">
          {silent.includes(subject) ? t("nothingToPlay") : null}
        </p>
        {accounts.length > 0 ? (
          <SelectField
            id="channelAccountId"
            label={t("account")}
            hint={t("accountHint")}
            defaultValue={value("channelAccountId", accounts[0]?.value ?? "")}
            options={accounts}
            error={error("channelAccountId")}
          />
        ) : null}
        <FormField
          id="linkExpiryDays"
          type="number"
          inputMode="numeric"
          label={t("linkExpiryDays")}
          hint={t("linkExpiryHint")}
          min={campaignLimits.linkExpiryDays.min}
          max={campaignLimits.linkExpiryDays.max}
          defaultValue={value("linkExpiryDays", DEFAULT_EXPIRY_DAYS)}
          className="w-32"
          error={error("linkExpiryDays")}
        />
        <CheckboxField
          id="allowDownload"
          label={t("allowDownload")}
          hint={t("allowDownloadHint")}
          defaultChecked={value("allowDownload", "") === "on"}
          error={error("allowDownload")}
        />
        <CheckboxField
          id="feedbackBeforeDownload"
          label={t("feedbackBeforeDownload")}
          hint={t("feedbackBeforeDownloadHint")}
          defaultChecked={value("feedbackBeforeDownload", "") === "on"}
          error={error("feedbackBeforeDownload")}
        />
        <SelectField
          id="playLimit"
          label={t("playLimit")}
          hint={t("playLimitHint")}
          defaultValue={value("playLimit", "")}
          options={playLimitOptions(t("noPlayLimit"), (count) => t("playLimitOption", { count }))}
          error={error("playLimit")}
        />
      </div>
      <StepBar note={t("nothingSent")}>
        <Button type="submit" size="lg" pending={pending} className={stepButtonClass}>
          {t("next")}
        </Button>
      </StepBar>
    </form>
  );
}
