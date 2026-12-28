"use client";

import { AutoRefresh } from "@/components/auto-refresh";

/** The worker looks for new uploads every minute, and one file takes well under a minute. */
const EVERY_MS = 10_000;
/** Long enough for the worker to come round twice. */
const SLOW_AFTER_MS = 3 * 60_000;
/** After this the page's own words say to reload it later. */
const STOP_AFTER_MS = 20 * 60_000;

/** Brings the player to an open page once the worker has made it something to play. */
export function PreparingRefresh({ active = true }: { active?: boolean }) {
  return (
    <AutoRefresh
      active={active}
      intervalMs={EVERY_MS}
      slowAfterMs={SLOW_AFTER_MS}
      stopAfterMs={STOP_AFTER_MS}
    />
  );
}
