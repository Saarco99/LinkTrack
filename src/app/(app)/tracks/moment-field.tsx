"use client";

import { Dialog } from "@base-ui/react/dialog";
import { useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { describedBy, FieldShell } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { WheelPicker } from "@/components/ui/wheel-picker";
import { momentRange, turnMoment } from "@/lib/best-moment";
import { formatDuration, parseDuration } from "@/server/domain/track-length";
import { dialogClass } from "../campaigns/step-guard";

/** The best moment of a track, picked on a wheel. The form gets it as text, like "2:15". */
export function MomentField({
  id,
  label,
  hint,
  error,
  defaultValue,
  fileSeconds,
}: {
  id: string;
  label: string;
  hint: string;
  error?: string;
  defaultValue: string;
  /** How long the uploaded file is, for a track without a length of its own. */
  fileSeconds: number | null;
}) {
  const t = useTranslations("tracks.form.moment");
  const [chosen, setChosen] = useState(defaultValue);
  const [open, setOpen] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [length, setLength] = useState<number | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const range = momentRange(seconds, length);

  function start() {
    // The length can have been typed a moment ago, just above this field.
    const typed = button.current?.form?.elements.namedItem("durationSeconds");
    const known =
      (typed instanceof HTMLInputElement ? parseDuration(typed.value) : undefined) ?? fileSeconds;
    setLength(known);
    setSeconds(turnMoment(parseDuration(chosen) ?? 0, {}, known));
    setOpen(true);
  }

  return (
    <FieldShell id={id} label={label} hint={hint} error={error}>
      <input type="hidden" name={id} value={chosen} />
      <Button
        ref={button}
        id={id}
        type="button"
        variant="outline"
        // The label alone would hide the picked time from a screen reader.
        aria-label={t("button", { label, time: chosen || t("none") })}
        aria-haspopup="dialog"
        aria-describedby={describedBy({ id, label, hint, error })}
        data-invalid={error ? "" : undefined}
        onClick={start}
        className="justify-between font-normal tabular-nums data-invalid:border-destructive"
      >
        {chosen || <span className="text-muted-foreground">{t("none")}</span>}
        <span aria-hidden className="text-primary">
          {t(chosen ? "change" : "pick")}
        </span>
      </Button>
      <Dialog.Root open={open} onOpenChange={setOpen}>
        <Dialog.Portal>
          <Dialog.Backdrop className="fixed inset-0 z-40 bg-black/70" />
          <Dialog.Popup className={dialogClass}>
            <Dialog.Title className="font-pixel text-xl">{t("title")}</Dialog.Title>
            <Dialog.Description className="text-sm text-muted-foreground">
              {length ? t("textWithLength", { length: formatDuration(length) }) : t("text")}
            </Dialog.Description>
            <WheelPicker
              label={t("title")}
              columns={[
                {
                  id: "minutes",
                  label: t("minutes"),
                  unit: t("min"),
                  values: range.minutes,
                  value: Math.floor(seconds / 60),
                  onChange: (minutes) => setSeconds((now) => turnMoment(now, { minutes }, length)),
                  spoken: (count) => t("minutesSpoken", { count }),
                },
                {
                  id: "seconds",
                  label: t("seconds"),
                  unit: t("sec"),
                  values: range.seconds,
                  value: seconds % 60,
                  onChange: (value) =>
                    setSeconds((now) => turnMoment(now, { seconds: value }, length)),
                  format: (value) => String(value).padStart(2, "0"),
                  spoken: (count) => t("secondsSpoken", { count }),
                },
              ]}
            />
            <div className="flex flex-wrap justify-end gap-2">
              {chosen ? (
                <Button
                  type="button"
                  variant="ghost"
                  className="me-auto"
                  onClick={() => {
                    setChosen("");
                    setOpen(false);
                  }}
                >
                  {t("remove")}
                </Button>
              ) : null}
              <Dialog.Close render={<Button type="button" variant="outline" />}>
                {t("cancel")}
              </Dialog.Close>
              <Button
                type="button"
                onClick={() => {
                  setChosen(formatDuration(seconds));
                  setOpen(false);
                }}
              >
                {t("use", { time: formatDuration(seconds) })}
              </Button>
            </div>
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
    </FieldShell>
  );
}
