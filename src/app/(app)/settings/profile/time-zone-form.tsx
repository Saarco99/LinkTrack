"use client";

import { useTranslations } from "next-intl";
import { useActionState, useSyncExternalStore } from "react";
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
import { saveTimeZoneAction } from "./actions";

const neverChanges = () => () => {};

/**
 * The artist's own time zone. Until they choose one, the device's zone is
 * filled in as a suggestion; only their own press on Save stores it.
 */
export function TimeZoneForm({ current, choices }: { current: string; choices: TimeZoneChoices }) {
  const t = useTranslations("profile.timeZone");
  const tForms = useTranslations("forms");
  const errorText = useErrorText();
  const [state, formAction, pending] = useActionState(saveTimeZoneAction, idleFormState);
  // Null on the server and while hydrating, so both sides render the same.
  const device = useSyncExternalStore(neverChanges, deviceTimeZone, () => null);
  // Not after a save: whoever really wants UTC would see it change back.
  const suggestion = state.status === "saved" ? null : suggestedTimeZone(current, device);
  const chosen =
    state.status === "error" ? (state.values.timeZone ?? current) : (suggestion ?? current);
  // The browser may spell a zone in a way the server's list does not.
  const listed =
    choices.plain.some((zone) => zone.value === chosen) ||
    choices.areas.some((area) => area.options.some((zone) => zone.value === chosen));
  const plain = listed
    ? choices.plain
    : [...choices.plain, { value: chosen, label: timeZoneLabel(chosen) }];

  return (
    <form action={formAction} className="flex flex-col gap-4" noValidate>
      <h2 className="text-base font-medium">{t("heading")}</h2>
      {suggestion ? (
        <p className="text-sm">{t("suggestion", { zone: timeZoneLabel(suggestion) })}</p>
      ) : null}
      <SelectField
        // A new starting value needs a new field: the browser keeps the old choice.
        key={chosen}
        id="timeZone"
        label={t("label")}
        hint={t("hint")}
        defaultValue={chosen}
        options={plain}
        groups={choices.areas}
        error={state.status === "error" ? errorText(state.fieldErrors.timeZone) : undefined}
      />
      <div className="flex items-center gap-4">
        <Button type="submit" pending={pending}>
          {pending ? t("saving") : t("save")}
        </Button>
        <p role="status" className="text-sm text-muted-foreground">
          {state.status === "saved" ? tForms("saved") : null}
        </p>
      </div>
    </form>
  );
}
