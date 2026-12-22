"use client";

import { AlertDialog } from "@base-ui/react/alert-dialog";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import {
  START_KEYS,
  chosenStart,
  type MessageValues,
  type StartKey,
  type StartTexts,
} from "@/server/domain/message-compose";
import { replaceNeedsConfirm } from "@/server/domain/message-templates";

/** Ready-made texts to start from. Words the artist wrote are never replaced without asking. */
export function StartFrom({
  values,
  starts,
  templates,
  onPick,
}: {
  values: MessageValues;
  starts: StartTexts;
  /** A saved template's text, untouched, is not the artist's own words either. */
  templates: readonly MessageValues[];
  onPick: (values: MessageValues) => void;
}) {
  const t = useTranslations("campaigns.message");
  const [open, setOpen] = useState(false);
  // Kept while the dialog closes, so its text does not change on the way out.
  const [asked, setAsked] = useState<StartKey>("friend");
  const chosen = chosenStart(values, starts);

  function pick(key: StartKey) {
    if (replaceNeedsConfirm(values, starts, templates)) {
      setAsked(key);
      setOpen(true);
    } else {
      onPick(starts[key]);
    }
  }

  return (
    <fieldset className="min-w-0">
      <legend className="mb-2 font-pixel text-sm text-muted-foreground">{t("startFrom")}</legend>
      <div className="flex flex-wrap gap-2">
        {START_KEYS.map((key) => (
          <Button
            key={key}
            type="button"
            variant={chosen === key ? "default" : "outline"}
            aria-pressed={chosen === key}
            onClick={() => pick(key)}
          >
            {t(`starts.${key}.label`)}
          </Button>
        ))}
      </div>
      <AlertDialog.Root open={open} onOpenChange={setOpen}>
        <AlertDialog.Portal>
          <AlertDialog.Backdrop className="fixed inset-0 bg-black/70 motion-safe:animate-in motion-safe:fade-in" />
          <AlertDialog.Popup className="animate-rise fixed inset-x-4 top-1/2 mx-auto flex max-h-[calc(100dvh-2rem)] max-w-lg -translate-y-1/2 flex-col gap-4 overflow-y-auto pixel-box border bg-card p-5 text-card-foreground">
            <AlertDialog.Title className="font-pixel text-xl">
              {t("replace.title")}
            </AlertDialog.Title>
            <AlertDialog.Description className="text-sm text-muted-foreground">
              {t("replace.description", { name: t(`starts.${asked}.label`) })}
            </AlertDialog.Description>
            <div className="flex flex-wrap justify-end gap-2">
              <AlertDialog.Close render={<Button variant="outline" />}>
                {t("replace.cancel")}
              </AlertDialog.Close>
              <AlertDialog.Close render={<Button />} onClick={() => onPick(starts[asked])}>
                {t("replace.confirm")}
              </AlertDialog.Close>
            </div>
          </AlertDialog.Popup>
        </AlertDialog.Portal>
      </AlertDialog.Root>
    </fieldset>
  );
}
