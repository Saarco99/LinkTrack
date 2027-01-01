"use client";

import { useServerAction } from "@/components/use-server-action";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { FormError } from "@/components/form-error";
import { CheckboxField, FormField, SelectField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { useErrorText } from "@/components/use-error-text";
import { useFirstError } from "@/components/use-first-error";
import { GENRES, type Genre } from "@/server/domain/genres";
import { keyPlaceOf } from "@/server/domain/musical-key";
import { DEFAULT_POOL_DAYS, POOL_DAYS, STATEMENT_VERSION } from "@/server/domain/pool";
import type { SecondChance } from "@/server/services/pool";
import { DownloadFields } from "./download-fields";
import type { PutInPoolState } from "./pool-actions";
import { ShortPicker, type ShortTrack } from "./short-picker";

/** Genres, time and the statement about the rights and AI. `suggested` comes from the genre typed for the track. */
export function PutInPoolForm({
  action,
  suggested,
  again,
  bpm,
  musicalKey,
  allowed,
  short,
  marksOn,
}: {
  action: (state: PutInPoolState, formData: FormData) => Promise<PutInPoolState>;
  suggested: Genre | null;
  /** In again at once after a stay that few people heard: it starts as it was then. */
  again: SecondChance | null;
  /** What the track has already. */
  bpm: number | null;
  musicalKey: string | null;
  /** How many tracks the plan lets in at once. */
  allowed: number;
  /** Null for a track with nothing to choose: too short, or without a waveform. */
  short: { track: ShortTrack; first: number } | null;
  marksOn: boolean;
}) {
  const t = useTranslations("tracks.pool");
  const tGenres = useTranslations("genres");
  const errorText = useErrorText();
  const [state, send, pending] = useServerAction<PutInPoolState>(action, {
    status: "idle",
  });
  const form = useFirstError(state);
  const failed = state.status === "error" ? state : null;
  const values = failed?.values ?? {
    mainGenre: again?.genres[0] ?? suggested ?? "",
    secondGenre: again?.genres[1] ?? "",
    thirdGenre: again?.genres[2] ?? "",
    days: String(DEFAULT_POOL_DAYS),
    bpm: bpm?.toString() ?? "",
    musicalKey: musicalKey ?? "",
    messages: again?.takesMessages === false ? "" : "yes",
    downloads: again?.downloads ?? "ask",
    downloadFile: again?.downloadFile ?? "mp3",
  };
  const [typedKey, setTypedKey] = useState(musicalKey ?? "");
  const isUnknownKey = typedKey.trim() !== "" && keyPlaceOf(typedKey) === null;
  const error = (name: string) => errorText(failed?.fieldErrors[name]);
  const options = GENRES.map((genre) => ({ value: genre, label: tGenres(genre) }));
  const select = (id: "mainGenre" | "secondGenre" | "thirdGenre", none: string) => (
    <SelectField
      // React's reset after an action puts a select back to its first option.
      key={`${id}-${values[id]}`}
      id={id}
      label={t(id)}
      defaultValue={values[id]}
      options={[{ value: "", label: none }, ...options]}
      error={error(id)}
    />
  );
  return (
    <form ref={form} action={send} className="flex max-w-xl flex-col gap-5" noValidate>
      {select("mainGenre", t("pickGenre"))}
      <div className="grid gap-5 sm:grid-cols-2">
        {select("secondGenre", t("noGenre"))}
        {select("thirdGenre", t("noGenre"))}
      </div>
      {/* The page has both fields a second time, in the track's details. */}
      <div className="grid grid-cols-2 gap-5">
        <FormField
          id="pool-bpm"
          name="bpm"
          label={t("bpm")}
          hint={t("bpmHint")}
          defaultValue={values.bpm}
          error={error("bpm")}
          inputMode="numeric"
          maxLength={20}
        />
        <FormField
          id="pool-key"
          name="musicalKey"
          label={t("key")}
          // A word of help, never a refusal: some music is in no key of the list.
          hint={t(isUnknownKey ? "keyUnknown" : "keyHint")}
          defaultValue={values.musicalKey}
          error={error("musicalKey")}
          onBlur={(event) => setTypedKey(event.target.value)}
          autoComplete="off"
          maxLength={20}
        />
      </div>
      <fieldset>
        <legend className="text-sm font-medium">{t("howLong")}</legend>
        <div className="flex flex-wrap gap-x-6">
          {POOL_DAYS.map((days) => (
            <label key={days} className="flex min-h-11 cursor-pointer items-center gap-2 text-sm">
              <input
                type="radio"
                name="days"
                value={days}
                defaultChecked={values.days === String(days)}
                className="size-4 accent-primary focus-visible:outline-2 focus-visible:outline-ring"
              />
              {t("days", { count: days })}
            </label>
          ))}
        </div>
      </fieldset>
      {short ? <ShortPicker track={short.track} first={short.first} /> : null}
      <CheckboxField
        id="messages"
        value="yes"
        label={t("messages.allow")}
        hint={t("messages.allowHint")}
        defaultChecked={values.messages === "yes"}
      />
      <DownloadFields
        key={`${values.downloads}-${values.downloadFile}`}
        downloads={values.downloads ?? ""}
        downloadFile={values.downloadFile ?? ""}
        marksOn={marksOn}
      />
      <p className="border-s-2 border-signal ps-3 text-sm">{t("warning")}</p>
      <CheckboxField
        id="rights"
        value={STATEMENT_VERSION}
        label={t("rights")}
        hint={t("rightsHint")}
        defaultChecked={values.rights === String(STATEMENT_VERSION)}
        error={error("rights")}
      />
      <FormError
        message={failed?.problem ? t(`problem.${failed.problem}`, { count: allowed }) : null}
      />
      <div className="flex flex-col items-start gap-2">
        <Button type="submit" pending={pending}>
          {t(again ? "again.putIn" : "putIn")}
        </Button>
        <p className="text-xs text-muted-foreground">{t("restNote")}</p>
      </div>
    </form>
  );
}
