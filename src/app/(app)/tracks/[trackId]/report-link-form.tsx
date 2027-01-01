"use client";

import { useServerAction } from "@/components/use-server-action";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { FormError } from "@/components/form-error";
import { FormField, SelectField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useErrorText } from "@/components/use-error-text";
import { useFirstError } from "@/components/use-first-error";
import { REPORT_LINK_EXPIRY } from "@/server/domain/track-report";
import type { ReportLinkFormState } from "./support-actions";

async function writeClipboard(text: string): Promise<boolean> {
  try {
    if (!navigator.clipboard?.writeText) return false;
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Refused (no permission, an insecure page): the link stays on screen to copy by hand.
    return false;
  }
}

export function ReportLinkForm({
  action,
}: {
  action: (state: ReportLinkFormState, formData: FormData) => Promise<ReportLinkFormState>;
}) {
  const t = useTranslations("tracks.reports");
  const errorText = useErrorText();
  const [state, formAction, pending] = useServerAction(action, { status: "idle" });
  const form = useFirstError(state);
  const [copy, setCopy] = useState<{ url: string; worked: boolean } | null>(null);
  const linkId = useId();
  const values = state.status === "error" ? state.values : {};
  const errors = state.status === "error" ? state.fieldErrors : {};

  return (
    <div className="flex flex-col gap-4">
      <form ref={form} action={formAction} className="flex flex-col gap-4" noValidate>
        <FormError message={errors.form ? (errorText(errors.form) ?? null) : null} />
        <div className="grid gap-4 md:grid-cols-[1fr_14rem]">
          <FormField
            id="report-label"
            name="label"
            label={t("label")}
            hint={t("labelHint")}
            error={errorText(errors.label)}
            defaultValue={values.label ?? ""}
            autoComplete="off"
          />
          <SelectField
            id="report-expiry"
            name="expiry"
            label={t("expiry")}
            defaultValue={values.expiry ?? "never"}
            error={errorText(errors.expiry)}
            options={REPORT_LINK_EXPIRY.map((expiry) => ({
              value: expiry,
              label: t(`expiryOptions.${expiry}`),
            }))}
          />
        </div>
        <Button type="submit" variant="secondary" pending={pending} className="self-start">
          {pending ? t("creating") : t("create")}
        </Button>
      </form>

      {state.status === "created" ? (
        <div className="pixel-box flex flex-col gap-3 border p-4" role="status">
          <p className="text-sm">{t("created")}</p>
          <Label htmlFor={linkId}>{t("linkLabel")}</Label>
          <Input
            id={linkId}
            readOnly
            value={state.url}
            dir="ltr"
            className="font-mono"
            onFocus={(event) => event.currentTarget.select()}
          />
          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="button"
              variant="secondary"
              onClick={async () => {
                setCopy({ url: state.url, worked: await writeClipboard(state.url) });
              }}
            >
              {t("copy")}
            </Button>
            <a
              href={state.url}
              target="_blank"
              rel="noopener noreferrer"
              className="tap-room text-sm underline underline-offset-4"
            >
              {t("open")}
            </a>
            <p aria-live="polite" className="text-sm">
              {copy?.url === state.url ? t(copy.worked ? "copied" : "copyManually") : null}
            </p>
          </div>
        </div>
      ) : null}
    </div>
  );
}
