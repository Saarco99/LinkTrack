"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useDeviceTimeZone } from "@/components/device-time";

/**
 * When an email goes out, on the clock of the device in the artist's hand. An
 * estimate: the real gap between two sends is random.
 */
export function DeliveryTime({
  at,
  draft,
  serverText,
}: {
  at: Date;
  draft: boolean;
  /** `at` as the server wrote it: shown until the device's clock is known. */
  serverText: string;
}) {
  const t = useTranslations("campaigns.review.later");
  const format = useFormatter();
  const timeZone = useDeviceTimeZone();
  const when =
    timeZone === null
      ? serverText
      : format.dateTime(at, {
          weekday: "short",
          day: "numeric",
          month: "short",
          hour: "2-digit",
          minute: "2-digit",
          timeZone,
        });
  return (
    <p className="text-sm text-muted-foreground">
      {t(draft ? "ifApprovedNow" : "goesOut", { when })}
    </p>
  );
}
