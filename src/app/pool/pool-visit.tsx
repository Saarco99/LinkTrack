"use client";

import { createContext, useContext, type ReactNode } from "react";
import { ReleaseTracker, type ListenTracker } from "@/components/listen/listen-tracker";
import { useBeacons } from "@/components/listen/use-beacons";

const VisitContext = createContext<ReleaseTracker | null>(null);

/**
 * Collects what is heard while the pool is open and sends it, with the same
 * rules as a listening page. One visit for the whole page, and one tracker for
 * each track on it.
 */
export function PoolVisit({ sessionId, children }: { sessionId: string; children: ReactNode }) {
  const tracker = useBeacons("/pool", () => new ReleaseTracker(sessionId));
  return <VisitContext value={tracker}>{children}</VisitContext>;
}

export function usePoolTracker(entryId: string): ListenTracker {
  const visit = useContext(VisitContext);
  if (visit === null) throw new Error("usePoolTracker needs a PoolVisit around it");
  return visit.track(entryId);
}
