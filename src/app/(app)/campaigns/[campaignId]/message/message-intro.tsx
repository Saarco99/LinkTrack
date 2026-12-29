"use client";

import { useEffect, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Whether the campaign had a message when the artist came to this step. Saving
 * one here moves nothing under their hands; coming back from another step
 * counts as coming again, although the page is kept meanwhile.
 */
export function useCameToSaved(saved: boolean): boolean {
  const [came, setCame] = useState(saved);
  const [left, setLeft] = useState(false);
  if (left && saved) {
    setLeft(false);
    setCame(true);
  }
  // Runs when the page is put aside as well, not only when it is gone.
  useEffect(() => () => setLeft(true), []);
  return came;
}

/** On a phone the bar of steps says where this is, once the message was explained. */
export function MessageIntro({ saved, children }: { saved: boolean; children: ReactNode }) {
  const known = useCameToSaved(saved);
  return <div className={cn("flex flex-col gap-1", known && "max-sm:sr-only")}>{children}</div>;
}
