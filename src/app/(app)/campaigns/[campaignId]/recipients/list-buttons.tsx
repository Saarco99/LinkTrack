"use client";

import { useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Button } from "@/components/ui/button";
import { useHydrated } from "@/components/use-hydrated";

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
  const ready = useHydrated();
  const buttons = useRef<HTMLDivElement>(null);
  if (lists.length === 0) return null;
  const folded = !all && lists.length > SHOWN_LISTS + 1;
  // A picked list never hides: it has to be there to be taken off again.
  const shown = folded
    ? lists.filter((list, index) => index < SHOWN_LISTS || isPicked(list.name))
    : lists;
  const showAll = () => {
    const firstHidden = lists.findIndex((list) => !shown.includes(list));
    flushSync(() => setAll(true));
    // The pressed button is gone: the focus goes to the first list it brought.
    buttons.current?.querySelectorAll("button")[firstHidden]?.focus();
  };
  return (
    <div role="group" aria-labelledby="pick-lists" className="flex flex-col gap-2">
      <h3 id="pick-lists" className="font-pixel text-sm">
        {t("title")}
      </h3>
      <div ref={buttons} className="flex flex-wrap gap-2">
        {shown.map((list) => (
          <Button
            key={list.name}
            type="button"
            variant="outline"
            disabled={!ready}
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
          <Button type="button" variant="ghost" onClick={showAll}>
            {t("showAll", { count: lists.length })}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
