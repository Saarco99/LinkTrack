"use client";

import { useEffect } from "react";
import { setInboxCount } from "@/components/pool/inbox-badge";
import { useIsLookedAt } from "@/components/pool/use-is-looked-at";
import { useRefresh } from "@/components/use-refresh";
import { readNewsAction } from "./actions";

/** Notifications are read once somebody has the list in front of them. The marks stay until the next visit. */
export function ReadNews({ newestId }: { newestId: string }) {
  const lookedAt = useIsLookedAt();
  const refresh = useRefresh();
  useEffect(() => {
    if (!lookedAt) return;
    readNewsAction(newestId).then(
      (answer) => {
        if (!answer) return;
        setInboxCount(answer);
        // One came in while this list was on its way.
        if (answer.notifications > 0) void refresh();
      },
      // The next visit says it again.
      () => undefined,
    );
  }, [lookedAt, newestId, refresh]);
  return null;
}
