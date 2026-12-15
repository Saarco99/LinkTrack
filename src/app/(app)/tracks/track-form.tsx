"use client";

import { useTranslations } from "next-intl";
import { useActionState } from "react";
import { FormError } from "@/components/form-error";
import { FormField, SelectField, TextareaField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { useErrorText } from "@/components/use-error-text";
import { idleFormState, type FormState } from "@/lib/form";
import { TRACK_STATUSES } from "@/server/domain/tracks";

export type TrackFormValues = Record<
  | "title"
  | "version"
  | "artistDisplay"
  | "status"
  | "releaseDate"
  | "bpm"
  | "musicalKey"
  | "genre"
  | "durationSeconds"
  | "highlightSeconds"
  | "artworkUrl"
  | "notes",
  string
>;

export const emptyTrackValues: TrackFormValues = {
  title: "",
  version: "",
  artistDisplay: "",
  status: "unreleased",
  releaseDate: "",
  bpm: "",
  musicalKey: "",
  genre: "",
  durationSeconds: "",
  highlightSeconds: "",
  artworkUrl: "",
  notes: "",
};

export function TrackForm({
  action,
  initial,
  mode,
}: {
  action: (state: FormState, formData: FormData) => Promise<FormState>;
  initial: TrackFormValues;
  mode: "create" | "edit";
}) {
  const t = useTranslations();
  const errorText = useErrorText();
  const [state, formAction, pending] = useActionState(action, idleFormState);

  // React resets a form after its action. Feeding the typed values back as
  // defaults keeps them when validation fails.
  const value = (name: keyof TrackFormValues) =>
    state.status === "error" ? (state.values[name] ?? "") : initial[name];
  const error = (name: keyof TrackFormValues) =>
    state.status === "error" ? errorText(state.fieldErrors[name]) : undefined;
  const field = (name: keyof TrackFormValues) => ({
    id: name,
    defaultValue: value(name),
    error: error(name),
  });
  const label = (key: string) => t(`tracks.form.fields.${key}` as "tracks.form.fields.title");

  return (
    <form action={formAction} className="flex flex-col gap-4" noValidate>
      <FormError message={state.status === "error" ? (errorText(state.formError) ?? null) : null} />
      <FormField {...field("title")} label={label("title")} required maxLength={200} />
      <div className="grid gap-4 md:grid-cols-2">
        <FormField
          {...field("version")}
          label={label("version")}
          hint={label("versionHint")}
          maxLength={100}
        />
        <FormField
          {...field("artistDisplay")}
          label={label("artistDisplay")}
          hint={label("artistDisplayHint")}
          maxLength={200}
        />
        <SelectField
          {...field("status")}
          label={label("status")}
          options={TRACK_STATUSES.map((status) => ({
            value: status,
            label: t(`tracks.status.${status}`),
          }))}
        />
        <FormField {...field("releaseDate")} label={label("releaseDate")} type="date" />
        <FormField {...field("bpm")} label={label("bpm")} inputMode="numeric" maxLength={3} />
        <FormField
          {...field("musicalKey")}
          label={label("musicalKey")}
          hint={label("musicalKeyHint")}
          maxLength={20}
        />
        <FormField {...field("genre")} label={label("genre")} maxLength={60} />
        <FormField
          {...field("durationSeconds")}
          label={label("duration")}
          hint={label("durationHint")}
          inputMode="numeric"
        />
        <FormField
          {...field("highlightSeconds")}
          label={label("highlight")}
          hint={label("highlightHint")}
          inputMode="numeric"
        />
        <FormField {...field("artworkUrl")} label={label("artworkUrl")} type="url" />
      </div>
      <TextareaField
        {...field("notes")}
        label={label("notes")}
        hint={label("notesHint")}
        rows={4}
        maxLength={5000}
      />
      <div className="flex items-center gap-4">
        <Button type="submit" disabled={pending}>
          {mode === "create"
            ? t(pending ? "tracks.form.creating" : "tracks.form.create")
            : t(pending ? "tracks.form.saving" : "tracks.form.save")}
        </Button>
        <p role="status" className="text-sm text-muted-foreground">
          {state.status === "saved" ? t("forms.saved") : null}
        </p>
      </div>
    </form>
  );
}
