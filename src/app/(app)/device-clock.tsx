"use client";

import { useEffect, useRef } from "react";
import { deviceTimeZone } from "@/lib/device-time-zone";
import { followDeviceClockAction } from "./clock-actions";

/** Tells LinkTrack where the artist's clock is, so that nobody has to pick a time zone. */
export function DeviceClock({ current }: { current: string }) {
  const told = useRef(false);
  useEffect(() => {
    const device = deviceTimeZone();
    // Once per visit: the server may have a reason to keep its zone.
    if (told.current || device === null || device === current) return;
    told.current = true;
    // It is not what the artist came for, so a lost connection is no error.
    followDeviceClockAction(device).catch(() => undefined);
  }, [current]);
  return null;
}
