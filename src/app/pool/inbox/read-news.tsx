"use client";

import { useEffect } from "react";
import { setInboxCount } from "@/components/pool/inbox-badge";
import { useIsLookedAt } from "@/components/pool/use-is-looked-at";
import { readNewsAction } from "./actions";

/** Notifications are read once somebody has the list in front of them. The marks stay until the next visit. */
export function ReadNews({ newestId }: { newestId: string }) {
  const lookedAt = useIsLookedAt();
  useEffect(() => {
    if (!lookedAt) return;
    readNewsAction(newestId).then(
      (answer) => answer && setInboxCount(answer),
      // The next visit says it again.
      () => undefined,
    );
  }, [lookedAt, newestId]);
  return null;
}
