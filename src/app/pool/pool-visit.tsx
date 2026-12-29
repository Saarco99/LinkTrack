"use client";

import {
  createContext,
  useActionState,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { ReleaseTracker, type ListenTracker } from "@/components/listen/listen-tracker";
import { useBeacons } from "@/components/listen/use-beacons";
import type { CommentState, ContactState, ReactionState } from "./actions";

/** What a listener can do with a track, and what the page knows about it. */
interface Doings {
  reaction: ReactionState;
  contact: ContactState;
  comment: CommentState;
}
interface Visit {
  tracker: ReleaseTracker;
  /** The newest answers of this visit. "Back" shows a page as it was before them. */
  newest: { [Kind in keyof Doings]: Map<string, Doings[Kind]> };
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
  children,
}: {
  sessionId: string;
  /** The day of `sessionId`, in UTC. */
  day: string;
  children: ReactNode;
}) {
  const [visit, setVisit] = useState({ sessionId, day });
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- only the browser knows if something plays
    if (day !== visit.day && !soundIsOn()) setVisit({ sessionId, day });
  }, [day, sessionId, visit.day]);
  return (
    <OneVisit key={visit.sessionId} sessionId={visit.sessionId}>
      {children}
    </OneVisit>
  );
}

function OneVisit({ sessionId, children }: { sessionId: string; children: ReactNode }) {
  const tracker = useBeacons("/pool", () => new ReleaseTracker(sessionId));
  const [visit] = useState<Visit>(() => ({
    tracker,
    newest: { reaction: new Map(), contact: new Map(), comment: new Map() },
  }));
  return <VisitContext value={visit}>{children}</VisitContext>;
}

function useVisit(): Visit {
  const visit = useContext(VisitContext);
  if (visit === null) throw new Error("A track of the pool needs a PoolVisit around it");
  return visit;
}

export const usePoolTracker = (entryId: string): ListenTracker => useVisit().tracker.track(entryId);

/**
 * useActionState that begins with the newest answer of this visit. Presses wait
 * in line, and each one gets the state the one before it left.
 */
export function useDoing<Kind extends keyof Doings>(
  kind: Kind,
  entryId: string,
  action: (state: Doings[Kind], formData: FormData) => Promise<Doings[Kind]>,
  initial: Doings[Kind],
) {
  const newest = useVisit().newest[kind];
  return useActionState<Doings[Kind], FormData>(
    async (previous, formData) => {
      const next = await action(previous as Doings[Kind], formData);
      newest.set(entryId, next);
      return next;
    },
    (newest.get(entryId) ?? initial) as Awaited<Doings[Kind]>,
  );
}
