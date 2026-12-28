"use client";

import { useTranslations } from "next-intl";
import { useId, useState, type Ref } from "react";
import { flushSync } from "react-dom";
import { Button } from "@/components/ui/button";
import { waysFor, type Picks } from "@/server/domain/campaign-recipients";
import type { RecipientCandidate } from "@/server/repositories/campaigns";
import { useWaysText } from "./person-row";

/**
 * Who is picked, above the main button in the bar. It scrolls by itself, so
 * the button stays where it is however many people there are.
 */
export function PickedPeople({
  id,
  ref,
  picks,
  known,
  onRemove,
  onClear,
  onClose,
}: {
  id: string;
  ref: Ref<HTMLElement>;
  picks: Picks;
  known: ReadonlyMap<string, RecipientCandidate>;
  onRemove: (person: RecipientCandidate) => void;
  /** Called too when the last one is removed. */
  onClear: () => void;
  onClose: () => void;
}) {
  const t = useTranslations("campaigns.recipients.picks");
  const waysText = useWaysText();
  const rowId = useId();
  const [said, setSaid] = useState("");
  const people = [...picks.keys()]
    .flatMap((contactId) => known.get(contactId) ?? [])
    .sort((a, b) => a.name.localeCompare(b.name));

  function remove(person: RecipientCandidate, index: number) {
    const next = people[index + 1] ?? people[index - 1];
    if (!next) return onClear();
    // The pressed button goes, so the focus moves to the person beside it.
    flushSync(() => {
      onRemove(person);
      setSaid(t("removed", { name: person.name }));
    });
    document.getElementById(`${rowId}-${next.contactId}`)?.focus();
  }

  return (
    <section
      id={id}
      ref={ref}
      tabIndex={-1}
      aria-label={t("title")}
      onKeyDown={(event) => {
        if (event.key === "Escape") onClose();
      }}
      className="max-h-[40dvh] overflow-y-auto overscroll-contain outline-none"
    >
      <p role="status" className="sr-only">
        {said}
      </p>
      <ul className="divide-y divide-border">
        {people.map((person, index) => (
          <li key={person.contactId} className="flex min-h-11 items-center gap-3 py-1 text-sm">
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="font-medium break-words">{person.name}</span>
              <span className="text-muted-foreground">
                {waysText(waysFor(person, picks.get(person.contactId)))}
              </span>
            </span>
            <Button
              id={`${rowId}-${person.contactId}`}
              type="button"
              variant="ghost"
              size="sm"
              aria-label={t("removeNamed", { name: person.name })}
              onClick={() => remove(person, index)}
            >
              {t("remove")}
            </Button>
          </li>
        ))}
      </ul>
      <Button type="button" variant="link" size="sm" className="px-0" onClick={onClear}>
        {t("clear")}
      </Button>
    </section>
  );
}
