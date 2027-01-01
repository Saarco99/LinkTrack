"use client";

import { useEffect, useState } from "react";
import type { BeaconBatch, BeaconSource } from "./listen-tracker";

/** While something is new (listening time, a milestone), it goes out this often. */
const FLUSH_INTERVAL_MS = 10_000;

/**
 * Sends batches from the tracker: with fetch while the page is open, and with
 * sendBeacon when it is hidden or closed, which outlives the page. `basePath`
 * is the page's own address: `/l/{token}`, `/c/{token}` or `/pool`.
 */
export function useBeacons<Source extends BeaconSource>(basePath: string, create: () => Source) {
  const [tracker] = useState(create);

  useEffect(() => {
    const url = `${basePath}/beacon`;
    const visible = () => document.visibilityState === "visible";
    const send = (batch: BeaconBatch, final: boolean) => {
      const body = JSON.stringify(batch);
      if (final) {
        if (navigator.sendBeacon(url, new Blob([body], { type: "text/plain" }))) {
          tracker.confirm(batch);
        }
        return;
      }
      fetch(url, {
        method: "POST",
        body,
        keepalive: true,
        headers: { "content-type": "text/plain" },
      })
        .then((response) => {
          if (response.ok) tracker.confirm(batch);
        })
        .catch(() => undefined);
    };
    const flush = (final: boolean) => {
      for (const batch of tracker.takeBatches(visible())) send(batch, final);
    };

    const onVisibility = () => {
      if (visible()) {
        tracker.pageVisible();
        flush(false);
      } else {
        tracker.leave?.(false);
        flush(true);
      }
    };
    const onPageHide = () => {
      tracker.leave?.(true);
      flush(true);
    };

    if (visible()) {
      tracker.pageVisible();
      flush(false);
    }
    const timer = window.setInterval(() => flush(false), FLUSH_INTERVAL_MS);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onPageHide);
      onPageHide();
    };
  }, [basePath, tracker]);

  return tracker;
}
