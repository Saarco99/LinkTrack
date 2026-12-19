"use client";

import { useSyncExternalStore } from "react";
import { useFormatter, useTranslations } from "next-intl";

const neverChanges = () => () => {};
const deviceTimeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/**
 * When an email goes out, in the artist's time and, when known, the
 * recipient's. An estimate: the real gap between two sends is random.
 */
export function DeliveryTime({
  at,
  draft,
  artistTimeZone,
  serverText,
  theirs,
  mentionMissingZone,
}: {
  at: Date;
  draft: boolean;
  /** The workspace's own zone; null means the artist never chose one. */
  artistTimeZone: string | null;
  /** `at` as the server wrote it: shown until the device's zone is known. */
  serverText: string;
  /** The same moment on the recipient's clock; null when their zone is unknown. */
  theirs: string | null;
  mentionMissingZone: boolean;
}) {
  const t = useTranslations("campaigns.review.morning");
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
          timeZoneName: "short",
          timeZone: deviceZone,
        })
      : serverText;
  return (
    <p className="text-sm text-muted-foreground">
      {t(draft ? "ifApprovedNow" : "goesOut", { when })}
      {theirs ? ` · ${t("theirTime", { time: theirs })}` : null}
      {mentionMissingZone ? ` · ${t("noTimeZone")}` : null}
    </p>
  );
}
