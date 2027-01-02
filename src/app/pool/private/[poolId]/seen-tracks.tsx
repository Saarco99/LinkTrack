"use client";

import { useEffect } from "react";
import { setInboxCount } from "@/components/pool/inbox-badge";
import { useIsLookedAt } from "@/components/pool/use-is-looked-at";
import { seenTracksAction } from "../track-actions";

/** New tracks are seen once somebody has the list in front of them. Their marks stay until the list is read again. */
export function SeenTracks({ poolId, newestId }: { poolId: string; newestId: string }) {
  const lookedAt = useIsLookedAt();
  useEffect(() => {
    if (!lookedAt) return;
    seenTracksAction(poolId, newestId).then(
      (answer) => answer && setInboxCount(answer),
      // The next visit says it again.
      () => undefined,
    );
  }, [lookedAt, newestId, poolId]);
  return null;
}
