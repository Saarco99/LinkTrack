"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { CheckboxField, FormField, SelectField, TextareaField } from "@/components/form-field";
import { PixelIcon } from "@/components/pixel/icons";
import { Button } from "@/components/ui/button";
import { useErrorText } from "@/components/use-error-text";
import {
  MAX_NEW_PICTURES_BYTES,
  type EditorTrack,
  type ListenTrack,
  type PartDraft,
  type PartDraftOf,
  type PartErrors,
} from "@/server/domain/artist-page/editor";
import { partLimits } from "@/server/domain/artist-page/parts";
import { readPartPicture, type PartPictureError } from "./part-picture";

/** The picture of a link: where it is now, and its file when it is not saved yet. */
export interface DraftPicture {
  src: string;
  blob: Blob | null;
}

type EditorErrorCode =
  "invalidEmail" | "endsBeforeStart" | "privateLink" | "shortLink" | "shortLinkInWords";
const OWN_ERRORS: readonly string[] = [
  "invalidEmail",
  "endsBeforeStart",
  "privateLink",
  "shortLink",
  "shortLinkInWords",
] satisfies EditorErrorCode[];

function usePartErrorText() {
  const t = useTranslations("artistPage.errors");
  const shared = useErrorText();
  return (code: string | undefined) =>
    code !== undefined && OWN_ERRORS.includes(code) ? t(code as EditorErrorCode) : shared(code);
}

/** The fields of one part. Only one is open at a time, so a field is known by its name alone. */
export function PartForm({
  part,
  errors,
  tracks,
  listenTracks,
  picture,
  newPictureBytes,
  onChange,
  onPicture,
}: {
  part: PartDraft;
  errors: PartErrors;
  tracks: EditorTrack[];
  listenTracks: ListenTrack[];
  picture: DraftPicture | null;
  /** How much the pictures weigh that are not saved yet. */
  newPictureBytes: number;
  onChange: (part: PartDraft) => void;
  onPicture: (blob: Blob | null) => void;
}) {
  const t = useTranslations("artistPage.form");
  const errorText = usePartErrorText();

  const days = (
    <div className="grid grid-cols-1 gap-4 min-[22.5rem]:grid-cols-2">
      <FormField
        id="part-showFrom"
        type="date"
        label={t("showFrom")}
        value={part.showFrom}
        error={errorText(errors.showFrom)}
        onChange={(event) => onChange({ ...part, showFrom: event.currentTarget.value })}
      />
      <FormField
        id="part-hideAfter"
        type="date"
        label={t("hideAfter")}
        value={part.hideAfter}
        error={errorText(errors.hideAfter)}
        onChange={(event) => onChange({ ...part, hideAfter: event.currentTarget.value })}
      />
    </div>
  );

  switch (part.kind) {
    case "link":
      return (
        <>
          <FormField
            id="part-title"
            label={t("buttonWords")}
            value={part.title}
            error={errorText(errors.title)}
            maxLength={partLimits.title}
            onChange={(event) => onChange({ ...part, title: event.currentTarget.value })}
          />
          <FormField
            id="part-url"
            type="url"
            inputMode="url"
            label={t("link")}
            placeholder="https://"
            autoCapitalize="none"
            value={part.url}
            error={errorText(errors.url)}
            maxLength={partLimits.url}
            onChange={(event) => onChange({ ...part, url: event.currentTarget.value })}
          />
          <FormField
            id="part-note"
            label={t("note")}
            value={part.note}
            error={errorText(errors.note)}
            maxLength={partLimits.note}
            onChange={(event) => onChange({ ...part, note: event.currentTarget.value })}
          />
          <PictureField picture={picture} newPictureBytes={newPictureBytes} onPicture={onPicture} />
          <CheckboxField
            id="part-standsOut"
            label={t("standsOut")}
            hint={t("standsOutHint")}
            checked={part.standsOut}
            onChange={(event) => onChange({ ...part, standsOut: event.currentTarget.checked })}
          />
          {days}
        </>
      );
    case "release": {
      const chosen = tracks.find((track) => track.trackId === part.trackId);
      const choices = tracks.filter((track) => track.isOut || track === chosen);
      if (choices.length === 0) {
        return (
          <p id="part-trackId" tabIndex={-1} className="text-sm">
            {t("noTracksOut")}{" "}
            <Link href="/tracks" className="tap-room underline underline-offset-4">
              {t("toTracks")}
            </Link>
          </p>
        );
      }
      return (
        <>
          <SelectField
            id="part-trackId"
            label={t("track")}
            hint={t("trackHint")}
            value={part.trackId}
            error={errorText(errors.trackId)}
            onChange={(event) => onChange({ ...part, trackId: event.currentTarget.value })}
            options={[
              { value: "", label: t("chooseTrack") },
              ...choices.map((track) => ({ value: track.trackId, label: track.title })),
            ]}
          />
          {chosen ? (
            <p className="text-sm">
              {!chosen.isOut
                ? t("trackNotOut")
                : chosen.stores.length > 0
                  ? t("stores", { count: chosen.stores.length })
                  : t("noStores")}{" "}
              <Link
                href={`/tracks/${chosen.trackId}`}
                className="tap-room underline underline-offset-4"
              >
                {t("toTrack")}
              </Link>
            </p>
          ) : null}
          <FormField
            id="part-note"
            label={t("note")}
            value={part.note}
            error={errorText(errors.note)}
            maxLength={partLimits.note}
            onChange={(event) => onChange({ ...part, note: event.currentTarget.value })}
          />
          {days}
        </>
      );
    }
    case "shows":
      return (
        <>
          <FormField
            id="part-title"
            label={t("heading")}
            value={part.title}
            error={errorText(errors.title)}
            maxLength={partLimits.title}
            onChange={(event) => onChange({ ...part, title: event.currentTarget.value })}
          />
          <ShowFields part={part} errors={errors} onChange={onChange} />
          {days}
        </>
      );
    case "text":
      return (
        <>
          <FormField
            id="part-title"
            label={t("headingIfAny")}
            value={part.title}
            error={errorText(errors.title)}
            maxLength={partLimits.title}
            onChange={(event) => onChange({ ...part, title: event.currentTarget.value })}
          />
          <TextareaField
            id="part-note"
            label={t("text")}
            rows={4}
            value={part.note}
            error={errorText(errors.note)}
            maxLength={partLimits.text}
            onChange={(event) => onChange({ ...part, note: event.currentTarget.value })}
          />
          {days}
        </>
      );
    case "booking":
      return (
        <>
          <FormField
            id="part-title"
            label={t("buttonWords")}
            value={part.title}
            error={errorText(errors.title)}
            maxLength={partLimits.title}
            onChange={(event) => onChange({ ...part, title: event.currentTarget.value })}
          />
          <FormField
            id="part-email"
            type="email"
            label={t("email")}
            hint={t("emailHint")}
            autoCapitalize="none"
            value={part.email}
            error={errorText(errors.email)}
            maxLength={partLimits.email}
            onChange={(event) => onChange({ ...part, email: event.currentTarget.value })}
          />
          {days}
        </>
      );
    case "listen":
      return (
        <>
          <FormField
            id="part-title"
            label={t("heading")}
            value={part.title}
            error={errorText(errors.title)}
            maxLength={partLimits.title}
            onChange={(event) => onChange({ ...part, title: event.currentTarget.value })}
          />
          <p className="max-w-prose text-sm">{t("soundHint")}</p>
          <ShortsNow tracks={listenTracks} />
          {days}
        </>
      );
  }
}

/** Which tracks visitors hear now, and why the others with a short are not among them. */
function ShortsNow({ tracks }: { tracks: ListenTrack[] }) {
  const t = useTranslations("artistPage.form");
  const list = (missing: ListenTrack["missing"]) => {
    const some = tracks.filter((track) => track.missing === missing);
    return some.length > 0 ? (
      <div>
        <p className="text-sm font-medium">{t(`shorts.${missing ?? "heard"}`)}</p>
        <ul className="list-disc ps-5 text-sm wrap-anywhere">
          {some.map((track) => (
            <li key={track.trackId}>
              <Link
                href={`/tracks/${track.trackId}`}
                className="tap-room underline underline-offset-4"
              >
                <bdi>{track.title}</bdi>
              </Link>
            </li>
          ))}
        </ul>
      </div>
    ) : null;
  };
  return (
    <div className="flex flex-col gap-3">
      {tracks.some((track) => track.heard) ? null : (
        <p className="text-sm">
          {t("shorts.none")}{" "}
          <Link href="/tracks" className="tap-room underline underline-offset-4">
            {t("toTracks")}
          </Link>
        </p>
      )}
      {list(null)}
      {list("notOut")}
      {list("otherName")}
    </div>
  );
}

const NEW_SHOW = { date: "", place: "", city: "", url: "" };

function ShowFields({
  part,
  errors,
  onChange,
}: {
  part: PartDraftOf<"shows">;
  errors: PartErrors;
  onChange: (part: PartDraft) => void;
}) {
  const t = useTranslations("artistPage.form");
  const errorText = usePartErrorText();
  const list = useRef<HTMLUListElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const { shows } = part;
  const change = (index: number, values: Partial<typeof NEW_SHOW>) =>
    onChange({
      ...part,
      shows: shows.map((show, at) => (at === index ? { ...show, ...values } : show)),
    });
  return (
    <div className="flex flex-col items-start gap-4">
      <ul ref={list} className="flex w-full flex-col gap-4 empty:hidden">
        {shows.map((show, index) => {
          const field = (name: keyof typeof NEW_SHOW) => ({
            id: `part-shows.${index}.${name}`,
            value: show[name],
            error: errorText(errors[`shows.${index}.${name}`]),
            onChange: (event: { currentTarget: { value: string } }) =>
              change(index, { [name]: event.currentTarget.value }),
          });
          return (
            <li key={index} className="border-s-2 border-border ps-3">
              <fieldset className="grid min-w-0 gap-3 sm:grid-cols-2">
                <legend className="mb-2 flex w-full items-center justify-between text-sm font-medium">
                  {t("date", { number: index + 1 })}
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={t("removeDate", { number: index + 1 })}
                    onClick={() => {
                      onChange({ ...part, shows: shows.filter((_, at) => at !== index) });
                      addButton.current?.focus();
                    }}
                  >
                    <PixelIcon name="close" />
                  </Button>
                </legend>
                <FormField {...field("date")} type="date" label={t("day")} />
                <FormField {...field("place")} label={t("place")} maxLength={partLimits.place} />
                <FormField {...field("city")} label={t("city")} maxLength={partLimits.place} />
                <FormField
                  {...field("url")}
                  type="url"
                  inputMode="url"
                  label={t("tickets")}
                  placeholder="https://"
                  autoCapitalize="none"
                  maxLength={partLimits.url}
                />
              </fieldset>
            </li>
          );
        })}
      </ul>
      <Button
        ref={addButton}
        type="button"
        variant="outline"
        disabled={shows.length >= partLimits.shows}
        onClick={() => {
          onChange({ ...part, shows: [...shows, NEW_SHOW] });
          // Once the new fields are there.
          requestAnimationFrame(() =>
            list.current?.querySelector<HTMLElement>("li:last-child input")?.focus(),
          );
        }}
      >
        <PixelIcon name="plus" />
        {t("addDate")}
      </Button>
      <p className="text-sm text-muted-foreground">{t("datesHint")}</p>
    </div>
  );
}

function PictureField({
  picture,
  newPictureBytes,
  onPicture,
}: {
  picture: DraftPicture | null;
  newPictureBytes: number;
  onPicture: (blob: Blob | null) => void;
}) {
  const t = useTranslations("artistPage.picture");
  const input = useRef<HTMLInputElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const [error, setError] = useState<PartPictureError | "saveFirst" | null>(null);
  const choose = async (file: File) => {
    setError(null);
    const read = await readPartPicture(file);
    if (!read.ok) return setError(read.error);
    if (newPictureBytes + read.blob.size > MAX_NEW_PICTURES_BYTES) return setError("saveFirst");
    onPicture(read.blob);
  };
  return (
    <div role="group" aria-labelledby="part-picture" className="flex flex-col gap-2">
      <span id="part-picture" className="text-sm font-medium">
        {t("label")}
      </span>
      <div className="flex flex-wrap items-center gap-2">
        {picture ? (
          // eslint-disable-next-line @next/next/no-img-element -- a small file of our own, or one that is not saved yet
          <img src={picture.src} alt="" className="size-12 border object-cover" />
        ) : null}
        <Button ref={button} type="button" variant="outline" onClick={() => input.current?.click()}>
          {picture ? t("change") : t("add")}
        </Button>
        {picture ? (
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              setError(null);
              onPicture(null);
              button.current?.focus();
            }}
          >
            {t("remove")}
          </Button>
        ) : null}
      </div>
      <input
        ref={input}
        type="file"
        accept="image/*"
        aria-label={t("choose")}
        tabIndex={-1}
        className="sr-only"
        onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file) void choose(file);
        }}
      />
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {t(`errors.${error}`)}
        </p>
      ) : null}
    </div>
  );
}
