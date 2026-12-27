"use client";

import { useTranslations } from "next-intl";
import { useActionState } from "react";
import { FormError } from "@/components/form-error";
import { CheckboxField, FormField, SelectField, TextareaField } from "@/components/form-field";
import { PhoneField } from "@/components/phone/phone-field";
import { Button } from "@/components/ui/button";
import { useFirstError } from "@/components/use-first-error";
import { idleFormState, type FormState } from "@/lib/form";
import type { PhoneCountry } from "@/lib/phone-code";
import {
  contactChannels,
  contactLimits,
  contactRoles,
  contactTiers,
} from "@/server/domain/contacts/contact-options";
import { SoundCloudProfileField } from "./soundcloud-profile-field";
import { useContactErrorText } from "./use-contact-error-text";

export type ContactFormValues = Record<
  | "name"
  | "alias"
  | "role"
  | "tier"
  | "email"
  | "soundcloudUrl"
  | "trackstackInboxUrl"
  | "instagramHandle"
  | "whatsappNumber"
  | "whatsappCountry"
  | "whatsappCodeTaken"
  | "country"
  | "timezone"
  | "preferredChannel"
  | "genres"
  | "tags"
  | "labelDemoPolicy"
  | "notes"
  | "doNotContact",
  string
>;

export const emptyContactValues: ContactFormValues = {
  name: "",
  alias: "",
  role: "other",
  tier: "",
  email: "",
  soundcloudUrl: "",
  trackstackInboxUrl: "",
  instagramHandle: "",
  whatsappNumber: "",
  whatsappCountry: "",
  whatsappCodeTaken: "",
  country: "",
  timezone: "",
  preferredChannel: "",
  genres: "",
  tags: "",
  labelDemoPolicy: "",
  notes: "",
  doNotContact: "",
};

export interface ContactFormOptions {
  countries: { value: string; label: string }[];
  timezones: { value: string; label: string }[];
  /** With the country code of their phone numbers. */
  phoneCountries: PhoneCountry[];
}

export function ContactForm({
  action,
  initial,
  options,
  mode,
  initialAvatarUrl = null,
}: {
  action: (state: FormState, formData: FormData) => Promise<FormState>;
  initial: ContactFormValues;
  options: ContactFormOptions;
  mode: "create" | "edit";
  /** The SoundCloud picture saved with the contact. */
  initialAvatarUrl?: string | null;
}) {
  const t = useTranslations("contacts");
  const tTags = useTranslations("campaigns.tags");
  const errorText = useContactErrorText();
  const [state, formAction, pending] = useActionState(action, idleFormState);
  const formRef = useFirstError(state);

  // React resets a form after its action. Feeding the typed values back as
  // defaults keeps them when validation fails.
  const value = (name: keyof ContactFormValues) =>
    state.status === "error" ? (state.values[name] ?? "") : initial[name];
  const field = (name: keyof ContactFormValues) => ({
    id: name,
    defaultValue: value(name),
    error: state.status === "error" ? errorText(state.fieldErrors[name]) : undefined,
  });
  const label = (key: string) => t(`form.fields.${key}` as "form.fields.name");

  return (
    <form ref={formRef} action={formAction} className="flex flex-col gap-6" noValidate>
      <FormError message={state.status === "error" ? (errorText(state.formError) ?? null) : null} />
      <div className="grid gap-4 md:grid-cols-2">
        <FormField
          {...field("name")}
          label={label("name")}
          required
          maxLength={contactLimits.name}
          autoComplete="off"
        />
        <FormField
          {...field("alias")}
          label={label("alias")}
          hint={t("form.fields.aliasHint", { field: tTags("nickname") })}
          maxLength={contactLimits.alias}
          autoComplete="off"
        />
        <SelectField
          {...field("role")}
          label={label("role")}
          options={contactRoles.map((role) => ({ value: role, label: t(`roles.${role}`) }))}
        />
        <SelectField
          {...field("tier")}
          label={label("tier")}
          hint={label("tierHint")}
          options={[
            { value: "", label: label("tierNone") },
            ...contactTiers.map((tier) => ({ value: tier, label: tier })),
          ]}
        />
      </div>

      <fieldset className="flex flex-col gap-4">
        <legend className="mb-1 text-lg font-medium">{t("form.channelsHeading")}</legend>
        <p className="text-sm text-muted-foreground">{t("form.channelsHint")}</p>
        <div className="grid gap-4 md:grid-cols-2">
          <FormField
            {...field("email")}
            label={label("email")}
            type="email"
            autoComplete="off"
            maxLength={320}
          />
          <SoundCloudProfileField
            defaultValue={value("soundcloudUrl")}
            initialAvatarUrl={initialAvatarUrl}
            label={label("soundcloudUrl")}
            hint={label("soundcloudUrlHint")}
            error={field("soundcloudUrl").error}
            onFound={(profile) => {
              // Fills the name only when the artist has not typed one.
              const name = formRef.current?.elements.namedItem("name");
              if (name instanceof HTMLInputElement && name.value.trim() === "") {
                name.value = profile.name;
              }
            }}
          />
          <FormField
            {...field("trackstackInboxUrl")}
            label={label("trackstackInboxUrl")}
            hint={label("trackstackInboxUrlHint")}
            autoComplete="off"
            maxLength={500}
          />
          <FormField
            {...field("instagramHandle")}
            label={label("instagramHandle")}
            hint={label("instagramHandleHint")}
            autoComplete="off"
            maxLength={500}
          />
          <PhoneField
            // After a save the page brings the number as stored: start from that.
            key={`${initial.whatsappCountry} ${initial.whatsappNumber}`}
            id="whatsappNumber"
            countryName="whatsappCountry"
            codeTakenName="whatsappCodeTaken"
            label={label("whatsappNumber")}
            error={field("whatsappNumber").error}
            initialNumber={value("whatsappNumber")}
            initialCountry={value("whatsappCountry")}
            initialCodeTaken={value("whatsappCodeTaken") === "on"}
            countries={options.phoneCountries}
            maxLength={contactLimits.whatsappNumber}
          />
          <SelectField
            {...field("preferredChannel")}
            label={label("preferredChannel")}
            options={[
              { value: "", label: label("preferredChannelNone") },
              ...contactChannels.map((channel) => ({
                value: channel,
                label: t(`channels.${channel}`),
              })),
            ]}
          />
        </div>
      </fieldset>

      <fieldset className="flex flex-col gap-4">
        <legend className="mb-1 text-lg font-medium">{t("form.detailsHeading")}</legend>
        <div className="grid gap-4 md:grid-cols-2">
          <SelectField
            {...field("country")}
            label={label("country")}
            options={[{ value: "", label: label("countryNone") }, ...options.countries]}
          />
          {/* About 400 zones: a text field with suggestions lets the artist
              type a city instead of scrolling. The server checks the name. */}
          <FormField
            {...field("timezone")}
            label={label("timezone")}
            hint={label("timezoneHint")}
            list="timezone-choices"
            placeholder={label("timezonePlaceholder")}
            autoComplete="off"
            spellCheck={false}
            maxLength={100}
          />
          <datalist id="timezone-choices">
            {options.timezones.map((zone) => (
              <option key={zone.value} value={zone.value} label={zone.label} />
            ))}
          </datalist>
          <FormField
            {...field("genres")}
            label={label("genres")}
            hint={label("listHint")}
            autoComplete="off"
          />
          <FormField
            {...field("tags")}
            label={label("tags")}
            hint={label("listHint")}
            autoComplete="off"
          />
        </div>
        <TextareaField
          {...field("labelDemoPolicy")}
          label={label("labelDemoPolicy")}
          hint={label("labelDemoPolicyHint")}
          maxLength={contactLimits.labelDemoPolicy}
        />
        <TextareaField
          {...field("notes")}
          label={label("notes")}
          hint={label("notesHint")}
          maxLength={contactLimits.notes}
        />
        <CheckboxField
          id="doNotContact"
          label={label("doNotContact")}
          hint={label("doNotContactHint")}
          defaultChecked={value("doNotContact") === "on"}
          error={state.status === "error" ? errorText(state.fieldErrors.doNotContact) : undefined}
        />
      </fieldset>

      {state.status === "saved" ? (
        <p role="status" className="text-sm text-muted-foreground">
          {t("form.saved")}
        </p>
      ) : null}
      <Button type="submit" pending={pending} className="self-start">
        {mode === "create"
          ? pending
            ? t("form.creating")
            : t("form.create")
          : pending
            ? t("form.saving")
            : t("form.save")}
      </Button>
    </form>
  );
}
