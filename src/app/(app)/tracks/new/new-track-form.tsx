"use client";

import { askServer } from "@/components/press-notice";
import { useTranslations } from "next-intl";
import { useId, useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type messages from "@/i18n/messages/en.json";
import { sendByHand } from "@/lib/form";
import type { ImportedTrackDetails } from "@/server/domain/soundcloud-import";
import { createTrackAction, lookupSoundCloudAction } from "../actions";
import { emptyTrackValues, TrackForm, type TrackFormValues } from "../track-form";

type ImportErrorKey = keyof (typeof messages)["tracks"]["import"]["errors"];

/** Fills only what the artist has not typed yet. */
function mergeDetails(current: TrackFormValues, details: ImportedTrackDetails): TrackFormValues {
  const merged = { ...current };
  for (const key of ["title", "version", "artistDisplay", "artworkUrl", "notes"] as const) {
    if (merged[key].trim() === "" && details[key] !== "") merged[key] = details[key];
  }
  return merged;
}

function readValues(form: HTMLFormElement | null): TrackFormValues {
  if (!form) return emptyTrackValues;
  const data = new FormData(form);
  const values = { ...emptyTrackValues };
  for (const key of Object.keys(values) as (keyof TrackFormValues)[]) {
    const value = data.get(key);
    if (typeof value === "string") values[key] = value;
  }
  return values;
}

export function NewTrackForm() {
  const t = useTranslations("tracks.import");
  const inputId = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const [link, setLink] = useState("");
  const [initial, setInitial] = useState(emptyTrackValues);
  // A new key remounts the form so its fields show the filled-in values.
  const [formKey, setFormKey] = useState(0);
  const [imported, setImported] = useState<{ url: string; title: string; artwork: string } | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const lookup = (url: string) => {
    if (url.trim() === "") return;
    setError(null);
    startTransition(async () => {
      const asked = await askServer(() => lookupSoundCloudAction(url));
      if (!asked.reached) return;
      const result = asked.answer;
      if (!result.ok) {
        const key = result.error as ImportErrorKey;
        setError(t.has(`errors.${key}`) ? t(`errors.${key}`) : t("errors.soundcloud_unreachable"));
        return;
      }
      setInitial(mergeDetails(readValues(formRef.current), result.details));
      setFormKey((key) => key + 1);
      setImported({
        url: result.url,
        title: result.details.title,
        artwork: result.details.artworkUrl,
      });
    });
  };

  const lookupForm = (form: FormData) => lookup(String(form.get("link") ?? ""));

  return (
    <div className="flex flex-col gap-8">
      <section
        aria-labelledby={`${inputId}-heading`}
        className="flex flex-col gap-3 pixel-box border p-4"
      >
        <div className="flex flex-col gap-1">
          <h2 id={`${inputId}-heading`} className="font-medium">
            {t("heading")}
          </h2>
          <p className="text-sm text-muted-foreground">{t("description")}</p>
        </div>
        <form
          className="flex flex-col gap-2 sm:flex-row sm:items-end"
          action={lookupForm}
          onSubmit={(event) => sendByHand(event, lookupForm)}
        >
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <Label htmlFor={inputId}>{t("label")}</Label>
            <Input
              id={inputId}
              name="link"
              // Text, not url: the SoundCloud app shares a sentence with the link in it.
              type="text"
              inputMode="url"
              placeholder="https://soundcloud.com/…"
              value={link}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? `${inputId}-error` : undefined}
              onChange={(event) => setLink(event.currentTarget.value)}
              onPaste={(event) => {
                const pasted = event.clipboardData.getData("text").trim();
                if (pasted) {
                  event.preventDefault();
                  setLink(pasted);
                  lookup(pasted);
                }
              }}
            />
          </div>
          <Button type="submit" variant="secondary" pending={pending} disabled={link.trim() === ""}>
            {pending ? t("looking") : t("fill")}
          </Button>
        </form>
        {error ? (
          <p id={`${inputId}-error`} role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
        {imported ? (
          <div role="status" className="flex items-center gap-3">
            {imported.artwork ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={imported.artwork}
                alt=""
                width={56}
                height={56}
                className="size-14 shrink-0 rounded object-cover"
              />
            ) : null}
            <p className="text-sm">
              {t("filled", { title: imported.title })}{" "}
              <span className="text-muted-foreground">{t("filledHint")}</span>
            </p>
          </div>
        ) : null}
      </section>

      <TrackForm
        key={formKey}
        formRef={formRef}
        action={createTrackAction}
        initial={initial}
        mode="create"
        soundcloudUrl={imported?.url}
      />
    </div>
  );
}
