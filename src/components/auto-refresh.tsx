"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/**
 * Reloads the page's server data every few seconds while `active`, so work
 * the worker does in the background (sending, replies) shows up without a
 * manual reload. Stops while the tab is hidden, and for good after
 * `stopAfterMs`, so a page left open does not ask forever.
 */
export function AutoRefresh({
  active,
  intervalMs = 5000,
  stopAfterMs,
}: {
  active: boolean;
  intervalMs?: number;
  stopAfterMs?: number;
}) {
  const router = useRouter();
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, intervalMs);
    const stop = () => window.clearInterval(timer);
    const end = stopAfterMs === undefined ? undefined : window.setTimeout(stop, stopAfterMs);
    return () => {
      stop();
      window.clearTimeout(end);
    };
  }, [active, intervalMs, stopAfterMs, router]);
  return null;
}
