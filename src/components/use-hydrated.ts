"use client";

import { useSyncExternalStore } from "react";

const neverChanges = () => () => {};

/** False in the server HTML and while React takes the page over, true from then on. */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    neverChanges,
    () => true,
    () => false,
  );
}
