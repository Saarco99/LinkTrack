"use client";

import {
  createContext,
  useActionState,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { ReleaseTracker, type ListenTracker } from "@/components/listen/listen-tracker";
import { useBeacons } from "@/components/listen/use-beacons";
import type { Answered, CommentState, ContactState, ReactionState } from "./actions";

/** What a listener can do with a track, and what the page knows about it. */
interface Doings {
  reaction: ReactionState;
  contact: ContactState;
  comment: CommentState;
}
interface Visit {
  tracker: ReleaseTracker;
  /** The newest answers of this visit. "Back" shows a page as it was before them. */
  newest: { [Kind in keyof Doings]: Map<string, Answered<Doings[Kind]>> };
  /** When the server read the page. An older answer knows less: something may have been taken back in the settings. */
  asOf: number;
}
const VisitContext = createContext<Visit | null>(null);

const soundIsOn = () => [...document.querySelectorAll("audio")].some((audio) => !audio.paused);

/**
 * Collects what is heard while the pool is open and sends it, with the same
 * rules as a listening page. One visit for the whole page, and one tracker for
 * each track on it. A visit belongs to one day: a page that stays open begins
 * a new one with the first click on another day, unless something plays.
 */
export function PoolVisit({
  sessionId,
  day,
  asOf,
  children,
}: {
  sessionId: string;
  /** The day of `sessionId`, in UTC. */
  day: string;
  asOf: number;
  children: ReactNode;
}) {
  const [visit, setVisit] = useState({ sessionId, day });
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- only the browser knows if something plays
    if (day !== visit.day && !soundIsOn()) setVisit({ sessionId, day });
  }, [day, sessionId, visit.day]);
  return (
    <OneVisit key={visit.sessionId} sessionId={visit.sessionId} asOf={asOf}>
      {children}
    </OneVisit>
  );
}

function OneVisit({
  sessionId,
  asOf,
  children,
}: {
  sessionId: string;
  asOf: number;
  children: ReactNode;
}) {
  const tracker = useBeacons("/pool", () => new ReleaseTracker(sessionId));
  const [newest] = useState<Visit["newest"]>(() => ({
    reaction: new Map(),
    contact: new Map(),
    comment: new Map(),
  }));
  const visit = useMemo(() => ({ tracker, newest, asOf }), [tracker, newest, asOf]);
  return <VisitContext value={visit}>{children}</VisitContext>;
}

function useVisit(): Visit {
  const visit = useContext(VisitContext);
  if (visit === null) throw new Error("A track of the pool needs a PoolVisit around it");
  return visit;
}

export const usePoolTracker = (entryId: string): ListenTracker => useVisit().tracker.track(entryId);

/**
 * useActionState that knows the newest answer of this visit, unless the page
 * was read after it. Presses wait in line, and each one starts from what the
 * one before it left.
 */
export function useDoing<Kind extends keyof Doings>(
  kind: Kind,
  entryId: string,
  action: (state: Doings[Kind], formData: FormData) => Promise<Answered<Doings[Kind]>>,
  initial: Doings[Kind],
): [Doings[Kind], (formData: FormData) => void, boolean] {
  const { newest, asOf } = useVisit();
  const current = () => {
    const kept = newest[kind].get(entryId);
    return kept && kept.at > asOf ? kept.state : initial;
  };
  // Its state only says that there is a new answer; `newest` holds it.
  const [, press, pending] = useActionState<number, FormData>(async (presses, formData) => {
    newest[kind].set(entryId, await action(current(), formData));
    return presses + 1;
  }, 0);
  return [current(), press, pending];
}
