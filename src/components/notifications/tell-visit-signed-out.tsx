"use client";

import { useVisit } from "./use-visit";

/** For the sign-in and sign-up pages. */
export function TellVisitSignedOut() {
  useVisit(null);
  return null;
}
