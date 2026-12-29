"use client";

import { useSyncExternalStore } from "react";
import { useFormatter, type DateTimeFormatOptions } from "next-intl";
import { deviceTimeZone } from "@/lib/device-time-zone";

const neverChanges = () => () => {};

/** Where this device's clock is; null on the server and while hydrating, so both render the same. */
export function useDeviceTimeZone(): string | null {
  return useSyncExternalStore(neverChanges, deviceTimeZone, () => null);
}

const DAY: DateTimeFormatOptions = { dateStyle: "medium" };
const DATE_AND_TIME: DateTimeFormatOptions = { ...DAY, timeStyle: "short" };

/**
 * A moment on the clock of whoever looks at it. The screens name no time zone,
 * so the hour has to be the one on their own phone or computer.
 */
export function DeviceTime({
  at,
  dayOnly = false,
  className,
}: {
  at: Date;
  dayOnly?: boolean;
  className?: string;
}) {
  const format = useFormatter();
  const zone = useDeviceTimeZone();
  const parts = dayOnly ? DAY : DATE_AND_TIME;
  return (
    <time dateTime={at.toISOString()} className={className}>
      {format.dateTime(at, zone === null ? parts : { ...parts, timeZone: zone })}
    </time>
  );
}
