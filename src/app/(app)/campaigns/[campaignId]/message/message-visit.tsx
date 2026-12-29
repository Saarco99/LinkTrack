"use client";

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";

interface Visit {
  /** The campaign had a message when the artist came to this step. */
  cameToSaved: boolean;
  /** Call before a save: what it brings back must not move the page. */
  saving: () => void;
}

const VisitContext = createContext<Visit>({ cameToSaved: false, saving: () => undefined });
export const useMessageVisit = () => useContext(VisitContext);

/**
 * One answer for the step's title and its texts to start from. A save made
 * here moves nothing under the artist's hands; coming back from another step
 * counts as coming again, although the page is kept meanwhile.
 */
export function MessageVisit({ saved, children }: { saved: boolean; children: ReactNode }) {
  const [cameToSaved, setCameToSaved] = useState(saved);
  const [left, setLeft] = useState(false);
  if (left && saved) {
    setLeft(false);
    setCameToSaved(true);
  }
  // Runs when the page is put aside as well, not only when it is gone.
  useEffect(() => () => setLeft(true), []);
  const visit = useMemo(() => ({ cameToSaved, saving: () => setLeft(false) }), [cameToSaved]);
  return <VisitContext value={visit}>{children}</VisitContext>;
}

/** On a phone the bar of steps says where this is, once the message was explained. */
export function MessageIntro({ children }: { children: ReactNode }) {
  const { cameToSaved } = useMessageVisit();
  return (
    <div className={cn("flex flex-col gap-1", cameToSaved && "max-sm:sr-only")}>{children}</div>
  );
}
