"use client";

import { useServerAction } from "@/components/use-server-action";
import { useTranslations } from "next-intl";
import { FormField, SelectField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { useErrorText } from "@/components/use-error-text";
import { useFirstError } from "@/components/use-first-error";
import type messages from "@/i18n/messages/en.json";
import { idleFormState, type FormState } from "@/lib/form";

type AssetErrorKey = keyof (typeof messages)["tracks"]["assets"]["errors"];

export function AddAssetForm({
  action,
}: {
  action: (state: FormState, formData: FormData) => Promise<FormState>;
}) {
  const t = useTranslations("tracks.assets");
  const errorText = useErrorText();
  const [state, formAction, pending, notReached] = useServerAction(action, idleFormState);
  const form = useFirstError(state);

  const urlCode = state.status === "error" ? state.fieldErrors.url : undefined;
  const urlError =
    urlCode && t.has(`errors.${urlCode as AssetErrorKey}`)
      ? t(`errors.${urlCode as AssetErrorKey}`)
      : errorText(urlCode);
  const values = state.status === "error" ? state.values : {};

  return (
    <form ref={form} action={formAction} className="flex flex-col gap-4" noValidate>
      <h3 className="text-base font-medium">{t("add.heading")}</h3>
      <div className="grid gap-4 md:grid-cols-[1fr_12rem]">
        <FormField
          id="url"
          label={t("add.url")}
          hint={t("add.urlHint")}
          error={urlError}
          defaultValue={values.url ?? ""}
          // Text, not url: the SoundCloud app shares a sentence with the link in it.
          type="text"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          required
        />
        <SelectField
          id="purpose"
          label={t("add.purpose")}
          defaultValue={values.purpose ?? "stream"}
          error={state.status === "error" ? errorText(state.fieldErrors.purpose) : undefined}
          options={[
            { value: "stream", label: t("purpose.stream") },
            { value: "download", label: t("purpose.download") },
          ]}
        />
      </div>
      <div className="flex items-center gap-4">
        <Button type="submit" variant="secondary" pending={pending}>
          {pending ? t("add.pending") : t("add.submit")}
        </Button>
        <p role="status" className="text-sm text-muted-foreground">
          {state.status === "saved" && !notReached ? t("add.added") : null}
        </p>
      </div>
    </form>
  );
}
