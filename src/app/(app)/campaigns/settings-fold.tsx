"use client";

import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState } from "react";
import { CheckboxField, FormField, SelectField } from "@/components/form-field";
import { useErrorText } from "@/components/use-error-text";
import type { FieldErrors } from "@/lib/form";
import { campaignLimits } from "@/server/domain/campaigns";
import { playLimitOptions } from "./play-limit-options";
import { settingsLine } from "./settings-line";
import { SETTINGS_FIELDS, type SettingsValues } from "./settings-values";

export interface AccountOption {
  value: string;
  label: string;
  email: string;
}

/** The fields as they are now; one this form does not have keeps its value. */
function settingsOnScreen(form: HTMLFormElement, before: SettingsValues): SettingsValues {
  const data = new FormData(form);
  return Object.fromEntries(
    SETTINGS_FIELDS.map((name) => [
      name,
      form.elements.namedItem(name) === null ? before[name] : String(data.get(name) ?? ""),
    ]),
  ) as SettingsValues;
}

function daysOf(text: string): number | null {
  const { min, max } = campaignLimits.linkExpiryDays;
  const days = Number(text);
  return text.trim() !== "" && Number.isInteger(days) && days >= min && days <= max ? days : null;
}

/**
 * The settings most artists leave alone, summed up in one line that opens. It
 * is a plain `<details>` with plain fields: they go along with the form while
 * it is closed, and it opens before the page's scripts are there.
 */
export function SettingsFold({
  values,
  errors,
  accounts,
  note,
  forPreset = false,
}: {
  /** What the fields start with. A new object fills them in again. */
  values: SettingsValues;
  errors: FieldErrors;
  accounts: readonly AccountOption[];
  /** Where the values come from, while the artist has not changed them. */
  note?: string | undefined;
  /** A preset has no "feedback first" and no play limit of its own. */
  forPreset?: boolean;
}) {
  const t = useTranslations("campaigns.settings");
  const errorText = useErrorText();
  const error = (name: (typeof SETTINGS_FIELDS)[number]) => errorText(errors[name]);
  // Next.js keeps earlier pages in the document. With the same ids there, a
  // press on "Allow downloads" could tick the box of a hidden form.
  const id = useId();
  const field = (name: (typeof SETTINGS_FIELDS)[number]) => ({ id: `${id}-${name}`, name });
  const refused = SETTINGS_FIELDS.some((name) => errors[name] !== undefined);
  const [filled, setFilled] = useState({ values, version: 0 });
  /** The fields keep their own state, as typed; this copy is for the line. */
  const [shown, setShown] = useState(values);
  const [open, setOpen] = useState(refused);
  if (filled.values !== values) {
    setFilled({ values, version: filled.version + 1 });
    setShown(values);
    // A field to correct has to be in sight, also for the focus that goes to it.
    if (refused) setOpen(true);
  }
  const readFields = (inside: HTMLElement) => {
    const form = inside.closest("form");
    if (form) setShown((before) => settingsOnScreen(form, before));
  };
  // Changed before the page's scripts were there, or put back by the browser
  // after a reload: nothing told the line, so it reads the fields as on a toggle.
  const row = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    row.current?.dispatchEvent(new Event("toggle"));
  }, []);
  const untouched = SETTINGS_FIELDS.every((name) => shown[name] === filled.values[name]);
  const account = accounts.find(({ value }) => value === shown.channelAccountId);

  return (
    <details
      ref={row}
      open={open}
      className="group pixel-box border bg-card"
      onChange={(event) => readFields(event.currentTarget)}
      onToggle={(event) => {
        setOpen(event.currentTarget.open);
        readFields(event.currentTarget);
      }}
    >
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-4 px-4 py-3 hover:text-primary focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none [&::-webkit-details-marker]:hidden">
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span data-testid="settings-line" className="text-sm break-words">
            {settingsLine(t, {
              linkExpiryDays: daysOf(shown.linkExpiryDays),
              allowDownload: shown.allowDownload === "on",
              ...(forPreset
                ? {}
                : {
                    feedbackBeforeDownload: shown.feedbackBeforeDownload === "on",
                    playLimit: shown.playLimit === "" ? null : Number(shown.playLimit),
                  }),
              from: accounts.length > 1 ? account?.email : null,
            })}
          </span>
          {note && untouched ? <span className="text-xs text-muted-foreground">{note}</span> : null}
        </span>
        <span className="shrink-0 text-sm underline underline-offset-4">
          <span className="group-open:hidden">{t("change")}</span>
          <span className="hidden group-open:inline">{t("close")}</span>
        </span>
      </summary>
      <div key={filled.version} className="flex flex-col gap-5 border-t border-border p-4">
        {accounts.length > 0 ? (
          <SelectField
            {...field("channelAccountId")}
            label={t("account")}
            hint={t("accountHint")}
            defaultValue={filled.values.channelAccountId || accounts[0]?.value}
            options={accounts.map(({ value, label }) => ({ value, label }))}
            error={error("channelAccountId")}
          />
        ) : null}
        <FormField
          {...field("linkExpiryDays")}
          type="number"
          inputMode="numeric"
          label={t("linkExpiryDays")}
          hint={t("linkExpiryHint")}
          min={campaignLimits.linkExpiryDays.min}
          max={campaignLimits.linkExpiryDays.max}
          defaultValue={filled.values.linkExpiryDays}
          className="w-32"
          error={error("linkExpiryDays")}
        />
        <CheckboxField
          {...field("allowDownload")}
          label={t("allowDownload")}
          hint={t("allowDownloadHint")}
          defaultChecked={filled.values.allowDownload === "on"}
          error={error("allowDownload")}
        />
        {forPreset ? (
          <p className="text-xs text-muted-foreground">{t("notInPreset")}</p>
        ) : (
          <>
            <CheckboxField
              {...field("feedbackBeforeDownload")}
              label={t("feedbackBeforeDownload")}
              hint={t("feedbackBeforeDownloadHint")}
              defaultChecked={filled.values.feedbackBeforeDownload === "on"}
              error={error("feedbackBeforeDownload")}
            />
            <SelectField
              {...field("playLimit")}
              label={t("playLimit")}
              hint={t("playLimitHint")}
              defaultValue={filled.values.playLimit}
              options={playLimitOptions(
                t("noPlayLimit"),
                (count) => t("playLimitOption", { count }),
                filled.values.playLimit === "" ? null : Number(filled.values.playLimit),
              )}
              error={error("playLimit")}
            />
          </>
        )}
      </div>
    </details>
  );
}
