"use client";

import { useEffect, useMemo, useState } from "react";
import {
  isFiltered,
  matchesFilters,
  type PeopleFilters,
} from "@/server/domain/campaign-recipients";
import type { RecipientCandidate } from "@/server/repositories/campaigns";

/** People as the server sends them; not complete when there are more than it sends at once. */
export interface LoadedPeople {
  people: RecipientCandidate[];
  complete: boolean;
}

/** How long typing has to stop before the server is asked. */
const TYPING_PAUSE_MS = 250;

/**
 * Null when the answer did not come: offline, or signed out in the meantime.
 * `whole` asks for everyone who can be added at once, to pick a list.
 */
export async function loadPeople(
  campaignId: string,
  filters: PeopleFilters,
  { signal, whole = false }: { signal: AbortSignal; whole?: boolean },
): Promise<LoadedPeople | null> {
  try {
    const response = await fetch(
      `/api/campaigns/${campaignId}/people?${new URLSearchParams({ ...filters, ...(whole ? { whole: "1" } : {}) })}`,
      { cache: "no-store", signal },
    );
    if (!response.ok) return null;
    const { people, complete } = (await response.json()) as LoadedPeople;
    return {
      complete,
      // Dates travel as text.
      people: people.map((person) => ({
        ...person,
        receivedTrack: person.receivedTrack && {
          ...person.receivedTrack,
          sentAt: person.receivedTrack.sentAt && new Date(person.receivedTrack.sentAt),
        },
      })),
    };
  } catch {
    return null;
  }
}

interface Answer {
  key: string;
  /** The page the answer belongs to: after people were added it is asked again. */
  of: LoadedPeople;
  /** Null when it did not come. */
  found: LoadedPeople | null;
}

const byId = (people: readonly RecipientCandidate[]) =>
  new Map(people.map((person) => [person.contactId, person]));

const keyOf = ({ q, tag, genre }: PeopleFilters) => JSON.stringify([q.trim(), tag, genre]);

/**
 * The people who match the filters. With everyone loaded that is known at once;
 * otherwise the server is asked, and until it answers the list shows who is
 * known already.
 */
export function usePeople({
  campaignId,
  all,
  opened,
  filters,
}: {
  campaignId: string;
  /** The people without any filter. */
  all: LoadedPeople;
  /** What the page was opened filtered to, when `all` is not everyone. */
  opened: { filters: PeopleFilters; loaded: LoadedPeople } | null;
  filters: PeopleFilters;
}) {
  const [answer, setAnswer] = useState<Answer | null>(
    opened && { key: keyOf(opened.filters), of: all, found: opened.loaded },
  );
  const [met, setMet] = useState<ReadonlyMap<string, RecipientCandidate>>(() =>
    byId(opened?.loaded.people ?? []),
  );
  const { q, tag, genre } = filters;
  const key = keyOf(filters);
  const mustAsk = !all.complete && isFiltered(filters);
  const answered = answer !== null && answer.key === key && answer.of === all;

  /** Everyone seen so far; what came with the page is the newest. */
  const known = useMemo(() => new Map([...met, ...byId(all.people)]), [met, all]);

  useEffect(() => {
    if (!mustAsk || answered) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      const found = await loadPeople(
        campaignId,
        { q: q.trim(), tag, genre },
        { signal: controller.signal },
      );
      if (controller.signal.aborted) return;
      if (found) setMet((before) => new Map([...before, ...byId(found.people)]));
      setAnswer({ key: keyOf({ q, tag, genre }), of: all, found });
    }, TYPING_PAUSE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [mustAsk, answered, campaignId, q, tag, genre, all]);

  const found = mustAsk && answered ? answer.found : null;
  return {
    known,
    /** Adds people who were asked for elsewhere, such as a whole list. */
    remember: (people: readonly RecipientCandidate[]) =>
      setMet((before) => new Map([...before, ...byId(people)])),
    people:
      found?.people ??
      (mustAsk ? [...known.values()] : all.people).filter((person) =>
        matchesFilters(person, filters),
      ),
    /** False when more people match than are listed; a search that runs or failed says so itself. */
    complete: mustAsk ? (found?.complete ?? true) : all.complete,
    searching: mustAsk && !answered,
    failed: mustAsk && answered && found === null,
    retry: () => setAnswer(null),
  };
}
