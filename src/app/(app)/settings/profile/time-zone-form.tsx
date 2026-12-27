"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useActionState, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { SelectField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { useErrorText } from "@/components/use-error-text";
import { deviceTimeZone } from "@/lib/device-time-zone";
import { idleFormState } from "@/lib/form";
import {
  suggestedTimeZone,
  timeZoneLabel,
  type TimeZoneChoices,
} from "@/server/domain/artist-time-zone";
import { saveTimeZoneAction, type TimeZoneFormState } from "./actions";

const neverChanges = () => () => {};

/**
 * The artist's own time zone. Until they choose one, the device's zone is
 * filled in as a suggestion; only their own press on Save stores it. A zone in
 * which a release day has begun already puts that track out, so the server asks
 * first and the form shows the question.
 */
export function TimeZoneForm({
  current,
  choices,
  canChange,
}: {
  current: string;
  choices: TimeZoneChoices;
  /** The owner; other members see the zone without the form. */
  canChange: boolean;
}) {
  const t = useTranslations("profile.timeZone");
  const tForms = useTranslations("forms");
  const format = useFormatter();
  const errorText = useErrorText();
  const [state, formAction, pending] = useActionState<TimeZoneFormState, FormData>(
    saveTimeZoneAction,
    idleFormState,
  );
  // Null on the server and while hydrating, so both sides render the same.
  const device = useSyncExternalStore(neverChanges, deviceTimeZone, () => null);
  // Not after a save: whoever really wants UTC would see it change back.
  const suggestion = state.status === "saved" ? null : suggestedTimeZone(current, device);
  const chosen =
    state.status === "error" || state.status === "confirm"
      ? (state.values.timeZone ?? current)
      : (suggestion ?? current);
  const [declined, setDeclined] = useState<TimeZoneFormState | null>(null);
  // "Not yet", or picking another zone, takes the question away.
  const asked = state.status === "confirm" && state !== declined ? state : null;
  const question = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (!asked) return;
    question.current?.focus({ preventScroll: true });
    // The whole question with its two buttons, not only its first line.
    question.current?.parentElement?.scrollIntoView({ block: "center" });
  }, [asked]);
  // The browser may spell a zone in a way the server's list does not.
  const listed =
    choices.plain.some((zone) => zone.value === chosen) ||
    choices.areas.some((area) => area.options.some((zone) => zone.value === chosen));
  const plain = listed
    ? choices.plain
    : [...choices.plain, { value: chosen, label: timeZoneLabel(chosen) }];

  const namesOf = ({ names, trackIds }: { names: string[]; trackIds: string[] }) => {
    const more = trackIds.length - names.length;
    return format.list(more > 0 ? [...names, t("ask.more", { count: more })] : names);
  };

  if (!canChange) {
    return (
      <section className="flex flex-col gap-2">
        <h2 className="text-base font-medium">{t("heading")}</h2>
        <p className="text-sm">{timeZoneLabel(current)}</p>
        <p className="text-sm text-muted-foreground">{tForms("errors.notOwner")}</p>
      </section>
    );
  }

  return (
    <form action={formAction} className="flex flex-col gap-4" noValidate>
      <h2 className="text-base font-medium">{t("heading")}</h2>
      {suggestion && !asked ? (
        <p className="text-sm">{t("suggestion", { zone: timeZoneLabel(suggestion) })}</p>
      ) : null}
      <SelectField
        // A new starting value needs a new field: the browser keeps the old choice.
        key={chosen}
        id="timeZone"
        label={t("label")}
        hint={t("hint")}
        defaultValue={chosen}
        onChange={() => setDeclined(state)}
        options={plain}
        groups={choices.areas}
        error={state.status === "error" ? errorText(state.fieldErrors.timeZone) : undefined}
      />
      <div className="flex items-center gap-4">
        {/* Off while the question is open, so only its own button answers it. */}
        <Button type="submit" pending={pending && !asked} disabled={pending || asked !== null}>
          {pending ? t("saving") : t("save")}
        </Button>
        <p role="status" className="text-sm text-muted-foreground">
          {state.status === "saved" ? tForms("saved") : null}
        </p>
      </div>
      {asked ? (
        <div
          role="group"
          aria-labelledby="time-zone-question"
          className="flex flex-col gap-3 pixel-box border border-signal bg-card p-4"
        >
          <p
            id="time-zone-question"
            ref={question}
            tabIndex={-1}
            className="font-medium outline-none"
          >
            {t("ask.question", {
              tracks: namesOf(asked),
              count: asked.trackIds.length,
              date: format.dateTime(new Date(`${asked.releaseDate}T12:00:00Z`), {
                dateStyle: "long",
                timeZone: "UTC",
              }),
              zone: timeZoneLabel(asked.timeZone),
            })}
          </p>
          <p className="text-sm">{t("ask.what")}</p>
          {asked.trackIds.map((id) => (
            <input key={id} type="hidden" name="askedTrack" value={id} />
          ))}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" name="confirmed" value={asked.timeZone} pending={pending}>
              {t("ask.yes")}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={() => setDeclined(asked)}
            >
              {t("ask.no")}
            </Button>
          </div>
        </div>
      ) : null}
    </form>
  );
}
