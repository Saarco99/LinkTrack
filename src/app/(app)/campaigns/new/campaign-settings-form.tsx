"use client";

import { useTranslations } from "next-intl";
import { useActionState } from "react";
import { FormError } from "@/components/form-error";
import { CheckboxField, FormField, SelectField, type SelectOption } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { useErrorText } from "@/components/use-error-text";
import { idleFormState } from "@/lib/form";
import { campaignLimits } from "@/server/domain/campaigns";
import { createCampaignAction } from "../actions";
import { playLimitOptions } from "../play-limit-options";

const DEFAULT_EXPIRY_DAYS = "30";

export function CampaignSettingsForm({
  tracks,
  releases,
  selected,
  accounts,
}: {
  tracks: SelectOption[];
  releases: SelectOption[];
  /** Picked on the release's own page. */
  selected: string | null;
  accounts: SelectOption[];
}) {
  const t = useTranslations("campaigns.settings");
  const errorText = useErrorText();
  const [state, formAction, pending] = useActionState(createCampaignAction, idleFormState);
  const failed = state.status === "error" ? state : null;
  const value = (name: string, fallback: string) => failed?.values[name] ?? fallback;
  const error = (name: string) => errorText(failed?.fieldErrors[name]);

  return (
    <form action={formAction} className="flex max-w-xl flex-col gap-5" noValidate>
      <FormError message={errorText(failed?.formError) ?? null} />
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
        defaultValue={value("trackId", selected ?? tracks[0]?.value ?? "")}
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
      <SelectField
        id="channelAccountId"
        label={t("account")}
        hint={t("accountHint")}
        defaultValue={value("channelAccountId", accounts[0]?.value ?? "")}
        options={accounts}
        error={error("channelAccountId")}
      />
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
      <Button type="submit" disabled={pending} className="self-start">
        {t("create")}
      </Button>
    </form>
  );
}
