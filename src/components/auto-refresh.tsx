"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { serverAnswers } from "@/lib/reach-server";

/** The pace once a wait turns out to be long: sending can take hours. */
const SLOW_MS = 30_000;

/** Whether to ask again, given how long the wait and the last question are ago. */
export function isRefreshDue(
  { waitingMs, askedMs }: { waitingMs: number; askedMs: number },
  { intervalMs, slowAfterMs }: { intervalMs: number; slowAfterMs: number },
): boolean {
  const pace = waitingMs < slowAfterMs ? intervalMs : Math.max(intervalMs, SLOW_MS);
  // A timer can run a little early; a whole turn must not be lost to that.
  return askedMs >= pace - 500;
}

/**
 * Reloads the page's server data every few seconds while `active`, so work
 * the worker does in the background (sending, replies) shows up without a
 * manual reload. After `slowAfterMs` it asks less often: every reload costs a
 * phone data and battery. Stops while the tab is hidden, goes on as soon as
 * it is back, and stops for good after `stopAfterMs`, so a page left open does
 * not ask forever.
 */
export function AutoRefresh({
  active,
  intervalMs = 5000,
  slowAfterMs = 60_000,
  stopAfterMs,
}: {
  active: boolean;
  intervalMs?: number;
  slowAfterMs?: number;
  stopAfterMs?: number;
}) {
  const router = useRouter();
  useEffect(() => {
    if (!active) return;
    const startedAt = Date.now();
    let askedAt = startedAt;
    let isOver = false;
    const ask = async () => {
      const now = Date.now();
      if (stopAfterMs !== undefined && now - startedAt >= stopAfterMs) return stop();
      if (document.visibilityState !== "visible") return;
      const age = { waitingMs: now - startedAt, askedMs: now - askedAt };
      if (!isRefreshDue(age, { intervalMs, slowAfterMs })) return;
      askedAt = now;
      // Without a connection, Next.js would leave the page for the browser's own error page.
      if ((await serverAnswers()) && !isOver) router.refresh();
    };
    const askNow = () => void ask();
    const timer = window.setInterval(askNow, intervalMs);
    document.addEventListener("visibilitychange", askNow);
    const stop = () => {
      isOver = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", askNow);
    };
    return stop;
  }, [active, intervalMs, slowAfterMs, stopAfterMs, router]);
  return null;
}
