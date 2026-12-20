"use client";

import { createContext, useContext, useState, type ComponentProps, type ReactNode } from "react";

const VisitContext = createContext<string | null>(null);

/**
 * Keeps one visit for as long as the listening page is open. Sending feedback
 * renders the page again, and every render signs a new visit id that no beacon
 * ever reported: a download or an answer that carried it would count nothing.
 */
export function ListenVisit({ sessionId, children }: { sessionId: string; children: ReactNode }) {
  const [visit] = useState(sessionId);
  return <VisitContext value={visit}>{children}</VisitContext>;
}

/** The signed id of the visit that is listening. */
export function useListenVisit(): string {
  const visit = useContext(VisitContext);
  if (visit === null) throw new Error("useListenVisit needs a ListenVisit around it");
  return visit;
}

/** A link of the listening page that counts in the visit it was pressed in. */
export function VisitLink({ path, ...props }: { path: string } & ComponentProps<"a">) {
  return <a href={`${path}?${new URLSearchParams({ s: useListenVisit() })}`} {...props} />;
}
