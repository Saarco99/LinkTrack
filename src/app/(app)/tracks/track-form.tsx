"use client";

import { useServerAction } from "@/components/use-server-action";
import { useTranslations } from "next-intl";
import { useState, type RefObject } from "react";
import { useImageFailure } from "@/components/use-image-failure";
import { FormError } from "@/components/form-error";
import { FormField, SelectField, TextareaField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { useErrorText } from "@/components/use-error-text";
import { useFirstError } from "@/components/use-first-error";
import { idleFormState, type FormState } from "@/lib/form";
import { TRACK_STATUSES } from "@/server/domain/tracks";
import { MomentField } from "./moment-field";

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
  formRef,
  soundcloudUrl,
  releaseDaySet = false,
  fileSeconds = null,
}: {
  action: (state: FormState, formData: FormData) => Promise<FormState>;
  initial: TrackFormValues;
  mode: "create" | "edit";
  formRef?: RefObject<HTMLFormElement | null>;
  /** Saved as the track's stream link when the track is created. */
  soundcloudUrl?: string;
  /** Release day owns the status and date: they show here but change there. */
  releaseDaySet?: boolean;
  /** How long the uploaded file is, once it is known. */
  fileSeconds?: number | null;
}) {
  const t = useTranslations();
  const errorText = useErrorText();
  const [state, formAction, pending, notReached] = useServerAction(action, idleFormState);
  const form = useFirstError(state, formRef);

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
    <form ref={form} action={formAction} className="flex flex-col gap-4" noValidate>
      {soundcloudUrl ? <input type="hidden" name="soundcloudUrl" value={soundcloudUrl} /> : null}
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
          disabled={releaseDaySet}
          hint={releaseDaySet ? label("setOnReleaseDay") : undefined}
          label={label("status")}
          options={TRACK_STATUSES.map((status) => ({
            value: status,
            label: t(`tracks.status.${status}`),
          }))}
        />
        <FormField
          {...field("releaseDate")}
          label={label("releaseDate")}
          hint={label(releaseDaySet ? "setOnReleaseDay" : "releaseDateHint")}
          disabled={releaseDaySet}
          type="date"
        />
        <FormField
          {...field("bpm")}
          label={label("bpm")}
          hint={label("bpmHint")}
          inputMode="numeric"
          maxLength={20}
        />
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
        <MomentField
          {...field("highlightSeconds")}
          label={label("highlight")}
          hint={label("highlightHint")}
          fileSeconds={fileSeconds}
        />
        <ArtworkField {...field("artworkUrl")} label={label("artworkUrl")} />
      </div>
      <TextareaField
        {...field("notes")}
        label={label("notes")}
        hint={label("notesHint")}
        rows={4}
        maxLength={5000}
      />
      <div className="flex items-center gap-4">
        {/* On a track's page, sending the track is the main button. */}
        <Button
          type="submit"
          variant={mode === "create" ? "default" : "secondary"}
          pending={pending}
        >
          {mode === "create"
            ? t(pending ? "tracks.form.creating" : "tracks.form.create")
            : t(pending ? "tracks.form.saving" : "tracks.form.save")}
        </Button>
        <p role="status" className="text-sm text-muted-foreground">
          {state.status === "saved" && !notReached ? t("forms.saved") : null}
        </p>
      </div>
    </form>
  );
}

/** The artwork link with a preview of the image it points to. */
function ArtworkField({
  id,
  label,
  defaultValue,
  error,
}: {
  id: string;
  label: string;
  defaultValue: string;
  error: string | undefined;
}) {
  const [url, setUrl] = useState(defaultValue);
  const { failed: broken, setFailed: setBroken, ref, onError } = useImageFailure();
  const showPreview = /^https:\/\/\S+$/.test(url) && !broken;
  return (
    <div className="flex items-end gap-3">
      <div className="min-w-0 flex-1">
        <FormField
          id={id}
          label={label}
          type="url"
          defaultValue={defaultValue}
          error={error}
          onChange={(event) => {
            setUrl(event.currentTarget.value.trim());
            setBroken(false);
          }}
        />
      </div>
      {showPreview ? (
        // A preview of an outside image for the artist only; next/image would
        // need every artwork host listed in the config.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          ref={ref}
          src={url}
          alt=""
          width={40}
          height={40}
          className="mb-0.5 size-10 shrink-0 rounded object-cover"
          onError={onError}
        />
      ) : null}
    </div>
  );
}
