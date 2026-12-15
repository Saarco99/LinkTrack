"use client";

import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { Input } from "@/components/ui/input";

export interface Person {
  id: string;
  name: string;
  alias: string | null;
  email: string | null;
}

/**
 * Checkboxes named `contactId`, with a search box and "select all shown".
 * Renders inside the caller's form, so it works for create, add and remove.
 */
export function PeoplePicker({ people, label }: { people: Person[]; label: string }) {
  const t = useTranslations("contacts.lists.picker");
  const id = useId();
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const needle = query.trim().toLowerCase();
  const shown = people.filter((person) =>
    [person.name, person.alias, person.email].some((value) =>
      value?.toLowerCase().includes(needle),
    ),
  );
  const allShown = shown.length > 0 && shown.every((person) => selected.has(person.id));

  const set = (ids: string[], checked: boolean) =>
    setSelected((previous) => {
      const next = new Set(previous);
      for (const one of ids) {
        if (checked) next.add(one);
        else next.delete(one);
      }
      return next;
    });

  return (
    <fieldset className="flex flex-col gap-3">
      <legend className="mb-2 text-sm font-medium">{label}</legend>
      <div className="flex flex-wrap items-center gap-4">
        <Input
          type="search"
          aria-label={t("search")}
          placeholder={t("search")}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className="max-w-xs"
        />
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="size-4 accent-primary"
            checked={allShown}
            disabled={shown.length === 0}
            onChange={(event) =>
              set(
                shown.map((person) => person.id),
                event.target.checked,
              )
            }
          />
          {t("selectShown", { count: shown.length })}
        </label>
      </div>
      {shown.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("nobody")}</p>
      ) : (
        <ul className="max-h-96 divide-y divide-border overflow-y-auto rounded-lg border border-border">
          {people.map((person) => {
            // Hidden people stay in the form, so a search never drops a choice.
            const hidden = !shown.includes(person);
            const boxId = `${id}-${person.id}`;
            return (
              <li
                key={person.id}
                hidden={hidden}
                className="flex flex-wrap items-center gap-3 px-4 py-2"
              >
                <input
                  type="checkbox"
                  id={boxId}
                  name="contactId"
                  value={person.id}
                  className="size-4 accent-primary"
                  checked={selected.has(person.id)}
                  onChange={(event) => set([person.id], event.target.checked)}
                />
                <label htmlFor={boxId} className="font-medium">
                  {person.name}
                  {person.alias ? (
                    <span className="font-normal text-muted-foreground"> · {person.alias}</span>
                  ) : null}
                </label>
                {person.email ? (
                  <span className="text-sm text-muted-foreground">{person.email}</span>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </fieldset>
  );
}
