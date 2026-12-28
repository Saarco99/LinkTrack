"use client";

import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState } from "react";
import { FormField, SelectField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { useHydrated } from "@/components/use-hydrated";
import type { PeopleFilters } from "@/server/domain/campaign-recipients";

/** Finds people while typing. The list and the genre are folded behind one button. */
export function PeopleSearch({
  filters,
  lists,
  genres,
  onChange,
  onClear,
}: {
  filters: PeopleFilters;
  lists: readonly string[];
  genres: readonly string[];
  onChange: (filters: PeopleFilters) => void;
  onClear: () => void;
}) {
  const t = useTranslations("campaigns.recipients");
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const ready = useHydrated();
  const toggle = useRef<HTMLButtonElement>(null);
  const { q, tag, genre } = filters;
  const active = [tag, genre].filter((value) => value !== "").length;
  // A list or genre from the address may be gone by now; it still shows as chosen.
  const options = (label: string, values: readonly string[], chosen: string) => [
    { value: "", label },
    ...(chosen === "" || values.includes(chosen) ? values : [chosen, ...values]).map((value) => ({
      value,
      label: value,
    })),
  ];
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <FormField
            id="q"
            type="search"
            label={t("search")}
            value={q}
            maxLength={200}
            autoComplete="off"
            // What is typed before the page is ready would show and find nobody.
            readOnly={!ready}
            onChange={(event) => onChange({ ...filters, q: event.target.value })}
          />
        </div>
        {lists.length + genres.length + active > 0 ? (
          <Button
            ref={toggle}
            type="button"
            variant="outline"
            aria-expanded={open}
            aria-controls={panelId}
            onClick={() => setOpen((shown) => !shown)}
          >
            {active > 0 ? (
              <>
                <span aria-hidden>
                  {t("filter")} · {active}
                </span>
                <span className="sr-only">{t("filterOn", { count: active })}</span>
              </>
            ) : (
              t("filter")
            )}
          </Button>
        ) : null}
      </div>
      <div
        id={panelId}
        hidden={!open}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          setOpen(false);
          toggle.current?.focus();
        }}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <SelectField
            id="tag"
            label={t("tag")}
            value={tag}
            options={options(t("allTags"), lists, tag)}
            onChange={(event) => onChange({ ...filters, tag: event.target.value })}
          />
          <SelectField
            id="genre"
            label={t("genre")}
            value={genre}
            options={options(t("allGenres"), genres, genre)}
            onChange={(event) => onChange({ ...filters, genre: event.target.value })}
          />
        </div>
      </div>
      {/* What is folded still says that it leaves people out. */}
      {active > 0 ? (
        <p className="flex flex-wrap items-center gap-x-3 border-s-2 border-signal ps-3 text-sm">
          <span className="min-w-0 break-words">
            {[
              tag === "" ? null : t("onlyList", { list: tag }),
              genre === "" ? null : t("onlyGenre", { genre }),
            ]
              .filter((text) => text !== null)
              .join(" · ")}
          </span>
          <Button
            type="button"
            variant="link"
            size="sm"
            className="px-0"
            onClick={() => {
              onClear();
              // This line goes with the filters.
              toggle.current?.focus();
            }}
          >
            {t("clear")}
          </Button>
        </p>
      ) : null}
    </div>
  );
}

/** Says a text to screen readers once it has stayed the same for a moment. */
export function QuietStatus({ text }: { text: string }) {
  const [said, setSaid] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setSaid(text), 700);
    return () => clearTimeout(timer);
  }, [text]);
  return (
    <p role="status" className="sr-only">
      {said}
    </p>
  );
}
