"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { Button } from "@/components/ui/button";

export interface PeopleList {
  name: string;
  people: number;
}

/** Shown before "Show all", so the people stay in reach on a phone. */
const SHOWN_LISTS = 6;

/** The artist's lists: one press picks everyone on it, the next takes them off again. */
export function ListButtons({
  lists,
  isPicked,
  loading,
  onPress,
}: {
  lists: readonly PeopleList[];
  isPicked: (list: string) => boolean;
  /** The list being asked for, when its people are not loaded yet. */
  loading: string | null;
  onPress: (list: PeopleList) => void;
}) {
  const t = useTranslations("campaigns.recipients.lists");
  const [all, setAll] = useState(false);
  if (lists.length === 0) return null;
  const folded = !all && lists.length > SHOWN_LISTS + 1;
  // A picked list never hides: it has to be there to be taken off again.
  const shown = folded
    ? lists.filter((list, index) => index < SHOWN_LISTS || isPicked(list.name))
    : lists;
  return (
    <div role="group" aria-labelledby="pick-lists" className="flex flex-col gap-2">
      <h3 id="pick-lists" className="font-pixel text-sm">
        {t("title")}
      </h3>
      <div className="flex flex-wrap gap-2">
        {shown.map((list) => (
          <Button
            key={list.name}
            type="button"
            variant="outline"
            aria-pressed={isPicked(list.name)}
            aria-busy={loading === list.name || undefined}
            onClick={() => onPress(list)}
            className="relative max-w-full shrink aria-pressed:border-primary aria-pressed:text-primary dark:aria-pressed:border-primary"
          >
            {t.rich("button", {
              list: list.name,
              count: list.people,
              // A long name is cut short, never the number of people.
              name: (words) => <span className="min-w-0 truncate">{words}</span>,
              unit: (words) => <span className="sr-only">{words}</span>,
            })}
          </Button>
        ))}
        {folded ? (
          <Button type="button" variant="ghost" onClick={() => setAll(true)}>
            {t("showAll", { count: lists.length })}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
