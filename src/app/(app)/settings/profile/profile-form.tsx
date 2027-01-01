"use client";

import { useServerAction } from "@/components/use-server-action";
import { useTranslations } from "next-intl";
import { FormField, TextareaField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { useErrorText } from "@/components/use-error-text";
import { useFirstError } from "@/components/use-first-error";
import { idleFormState } from "@/lib/form";
import { PROFILE_LINK_NAMES, type ProfileLinkName } from "@/server/domain/artist-profile";
import { saveProfileAction } from "./actions";

export type ProfileFormValues = Record<
  "displayName" | "bio" | "signature" | ProfileLinkName,
  string
>;

export function ProfileForm({ initial }: { initial: ProfileFormValues }) {
  const t = useTranslations("profile");
  const tForms = useTranslations("forms");
  const errorText = useErrorText();
  const [state, formAction, pending, notReached] = useServerAction(
    saveProfileAction,
    idleFormState,
  );
  const form = useFirstError(state);

  const field = (name: keyof ProfileFormValues) => ({
    id: name,
    label: t(`fields.${name}`),
    defaultValue: state.status === "error" ? (state.values[name] ?? "") : initial[name],
    error: state.status === "error" ? errorText(state.fieldErrors[name]) : undefined,
  });

  return (
    <form ref={form} action={formAction} className="flex flex-col gap-4" noValidate>
      <FormField {...field("displayName")} required maxLength={100} />
      <TextareaField {...field("bio")} hint={t("fields.bioHint")} rows={3} maxLength={2000} />
      <TextareaField
        {...field("signature")}
        hint={t("fields.signatureHint")}
        rows={3}
        maxLength={1000}
      />
      <fieldset className="flex flex-col gap-4">
        <legend className="mb-2 text-base font-medium">{t("linksHeading")}</legend>
        <div className="grid gap-4 md:grid-cols-2">
          {PROFILE_LINK_NAMES.map((name) => (
            <FormField key={name} {...field(name)} type="url" maxLength={500} />
          ))}
        </div>
      </fieldset>
      <div className="flex items-center gap-4">
        <Button type="submit" pending={pending}>
          {pending ? t("saving") : t("save")}
        </Button>
        <p role="status" className="text-sm text-muted-foreground">
          {state.status === "saved" && !notReached ? tForms("saved") : null}
        </p>
      </div>
    </form>
  );
}
