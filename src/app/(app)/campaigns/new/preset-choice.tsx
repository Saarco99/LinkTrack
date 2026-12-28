"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useId } from "react";
import { buttonVariants } from "@/components/ui/button";

export interface PresetOption {
  id: string;
  name: string;
  listName: string | null;
}

/**
 * "Start from a preset?", one press each. The choices are links, so they also
 * work before the page's scripts: the address then opens the form filled in.
 */
export function PresetChoice({
  presets,
  chosen,
  hrefOf,
  onPick,
}: {
  presets: readonly PresetOption[];
  chosen: PresetOption | null;
  hrefOf: (presetId: string | null) => string;
  onPick: (presetId: string | null) => void;
}) {
  const t = useTranslations("campaigns.settings.preset");
  const id = useId();
  const choices: { id: string | null; name: string }[] = [
    { id: null, name: t("none") },
    ...presets,
  ];
  return (
    <div role="group" aria-labelledby={id} className="flex flex-col gap-2">
      <p id={id} className="font-pixel text-sm leading-none">
        {t("question")}
      </p>
      <div className="flex flex-wrap gap-2">
        {choices.map((choice) => {
          const isChosen = choice.id === (chosen?.id ?? null);
          return (
            <Link
              key={choice.id ?? "none"}
              href={hrefOf(choice.id)}
              prefetch={false}
              aria-current={isChosen ? "true" : undefined}
              onClick={(event) => {
                // Opened in a new tab on purpose: leave this form as it is.
                if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                event.preventDefault();
                onPick(choice.id);
              }}
              className={buttonVariants({
                variant: isChosen ? "secondary" : "outline",
                className: "max-w-full",
              })}
            >
              {isChosen ? <span aria-hidden>✓</span> : null}
              <span className="truncate">{choice.name}</span>
            </Link>
          );
        })}
      </div>
      <p role="status" className="text-sm text-muted-foreground empty:hidden">
        {chosen === null
          ? null
          : chosen.listName === null
            ? t("writes", { preset: chosen.name })
            : t("writesAndAdds", { preset: chosen.name, list: chosen.listName })}
      </p>
    </div>
  );
}
