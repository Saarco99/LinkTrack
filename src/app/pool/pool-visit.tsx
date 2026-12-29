"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { ReleaseTracker, type ListenTracker } from "@/components/listen/listen-tracker";
import { useBeacons } from "@/components/listen/use-beacons";
import type { ReactionState } from "./actions";

interface Visit {
  tracker: ReleaseTracker;
  /** What was pressed in this visit. "Back" shows a page as it was before the press. */
  pressed: Map<string, ReactionState>;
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
  const [visit] = useState<Visit>(() => ({ tracker, pressed: new Map() }));
  return <VisitContext value={visit}>{children}</VisitContext>;
}

function useVisit(): Visit {
  const visit = useContext(VisitContext);
  if (visit === null) throw new Error("A track of the pool needs a PoolVisit around it");
  return visit;
}

export const usePoolTracker = (entryId: string): ListenTracker => useVisit().tracker.track(entryId);

export const usePressed = (): Visit["pressed"] => useVisit().pressed;
