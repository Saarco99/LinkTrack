"use client";

import { useSyncExternalStore } from "react";
import { useFormatter, useTranslations } from "next-intl";

const neverChanges = () => () => {};
const deviceTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/**
 * When an email goes out, on the artist's clock. An estimate: the real gap
 * between two sends is random.
 */
export function DeliveryTime({
  at,
  draft,
  artistTimeZone,
  serverText,
}: {
  at: Date;
  draft: boolean;
  /** The clock LinkTrack keeps for the artist; null until it knows one. */
  artistTimeZone: string | null;
  /** `at` as the server wrote it: shown until the device's zone is known. */
  serverText: string;
}) {
  const t = useTranslations("campaigns.review.later");
  const format = useFormatter();
  // Null on the server and while hydrating, so both sides render the same text.
  const deviceZone = useSyncExternalStore(neverChanges, deviceTimeZone, () => null);
  const when =
    artistTimeZone === null && deviceZone !== null
      ? format.dateTime(at, {
          weekday: "short",
          day: "numeric",
          month: "short",
          hour: "2-digit",
          minute: "2-digit",
          timeZone: deviceZone,
        })
      : serverText;
  return (
    <p className="text-sm text-muted-foreground">
      {t(draft ? "ifApprovedNow" : "goesOut", { when })}
    </p>
  );
}
