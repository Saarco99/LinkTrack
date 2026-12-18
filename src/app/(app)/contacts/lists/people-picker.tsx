"use client";

import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { ListPager } from "@/components/list-pager";
import { Input } from "@/components/ui/input";
import { pageWindow } from "@/lib/pages";

const PAGE_SIZE = 20;

export interface Person {
  id: string;
  name: string;
  alias: string | null;
  email: string | null;
}

/**
 * Checkboxes named `contactId`, in pages, with a search box and "select all".
 * Renders inside the caller's form, so it works for create, add and remove.
 */
export function PeoplePicker({ people, label }: { people: Person[]; label: string }) {
  const t = useTranslations("contacts.lists.picker");
  const id = useId();
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const needle = query.trim().toLowerCase();
  const shown = people.filter((person) =>
    [person.name, person.alias, person.email].some((value) =>
      value?.toLowerCase().includes(needle),
    ),
  );
  const pages = pageWindow(shown.length, page, PAGE_SIZE);
  const onPage = shown.slice(pages.offset, pages.offset + PAGE_SIZE);
  const onPageIds = new Set(onPage.map((person) => person.id));
  const pickedElsewhere = people.filter(
    (person) => selected.has(person.id) && !onPageIds.has(person.id),
  );
  const picked = people.filter((person) => selected.has(person.id)).length;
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
          onChange={(event) => {
            setQuery(event.target.value);
            setPage(1);
          }}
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
          {t("selectAll", { count: shown.length })}
        </label>
        {picked > 0 ? (
          <span className="text-sm text-muted-foreground" role="status">
            {t("picked", { count: picked })}
          </span>
        ) : null}
      </div>
      {/* People picked on another page, or hidden by the search, stay in the form. */}
      {pickedElsewhere.map((person) => (
        <input key={person.id} type="hidden" name="contactId" value={person.id} />
      ))}
      {shown.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("nobody")}</p>
      ) : (
        <ul className="divide-y divide-border pixel-box border">
          {onPage.map((person) => {
            const boxId = `${id}-${person.id}`;
            return (
              <li key={person.id} className="flex flex-wrap items-center gap-3 px-4 py-2">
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
      <ListPager window={pages} onPage={setPage} />
    </fieldset>
  );
}
