"use client";

import { useServerAction } from "@/components/use-server-action";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { FormError } from "@/components/form-error";
import { FormField, SelectField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { useErrorText } from "@/components/use-error-text";
import { useFirstError } from "@/components/use-first-error";
import type messages from "@/i18n/messages/en.json";
import { idleFormState, type FormState, type FormValues } from "@/lib/form";
import { SUPPORT_KINDS } from "@/server/domain/support-log";

type SupportErrorKey = keyof (typeof messages)["tracks"]["support"]["errors"];

export function SupportEntryForm({
  action,
  contacts,
  initial,
  mode,
  cancelHref,
}: {
  action: (state: FormState, formData: FormData) => Promise<FormState>;
  contacts: { id: string; name: string }[];
  initial: FormValues;
  mode: "add" | "edit";
  cancelHref: string | null;
}) {
  const t = useTranslations("tracks.support");
  const errorText = useErrorText();
  const [state, formAction, pending] = useServerAction(action, idleFormState);
  const form = useFirstError(state);
  const values = state.status === "error" ? state.values : initial;
  const fieldError = (name: string) => {
    const code = state.status === "error" ? state.fieldErrors[name] : undefined;
    return code && t.has(`errors.${code as SupportErrorKey}`)
      ? t(`errors.${code as SupportErrorKey}`)
      : errorText(code);
  };

  return (
    <form ref={form} action={formAction} className="flex flex-col gap-4" noValidate>
      <h3 id="support-form-heading" className="text-base font-medium">
        {mode === "add" ? t("form.addHeading") : t("form.editHeading")}
      </h3>
      <FormError message={state.status === "error" ? (errorText(state.formError) ?? null) : null} />
      <div className="grid gap-4 md:grid-cols-2">
        <SelectField
          id="support-contactId"
          name="contactId"
          label={t("form.contact")}
          defaultValue={values.contactId ?? ""}
          error={fieldError("contactId")}
          options={[
            { value: "", label: t("form.contactNone") },
            ...contacts.map((contact) => ({ value: contact.id, label: contact.name })),
          ]}
        />
        <FormField
          id="support-supporterName"
          name="supporterName"
          label={t("form.supporterName")}
          hint={t("form.supporterNameHint")}
          error={fieldError("supporterName")}
          defaultValue={values.supporterName ?? ""}
          autoComplete="off"
        />
        <SelectField
          id="support-kind"
          name="kind"
          label={t("form.kind")}
          defaultValue={values.kind ?? "radio"}
          error={fieldError("kind")}
          options={SUPPORT_KINDS.map((kind) => ({ value: kind, label: t(`kinds.${kind}`) }))}
        />
        <FormField
          id="support-playedOn"
          name="playedOn"
          label={t("form.playedOn")}
          type="date"
          error={fieldError("playedOn")}
          defaultValue={values.playedOn ?? ""}
          required
        />
        <FormField
          id="support-outlet"
          name="outlet"
          label={t("form.outlet")}
          hint={t("form.outletHint")}
          error={fieldError("outlet")}
          defaultValue={values.outlet ?? ""}
          autoComplete="off"
        />
        <FormField
          id="support-url"
          name="url"
          label={t("form.url")}
          hint={t("form.urlHint")}
          error={fieldError("url")}
          defaultValue={values.url ?? ""}
          type="url"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
        />
      </div>
      <div className="flex flex-wrap items-center gap-4">
        <Button type="submit" variant="secondary" pending={pending}>
          {mode === "add"
            ? pending
              ? t("form.adding")
              : t("form.add")
            : pending
              ? t("form.saving")
              : t("form.save")}
        </Button>
        {cancelHref ? (
          <Link
            href={cancelHref}
            className="tap-room text-sm text-muted-foreground hover:text-foreground"
          >
            {t("form.cancel")}
          </Link>
        ) : null}
      </div>
    </form>
  );
}
