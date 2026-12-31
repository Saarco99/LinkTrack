"use client";

import { useTranslations } from "next-intl";
import { DeviceTime } from "@/components/device-time";
import type { FullTrackAccess } from "@/server/domain/pool-full-track";
import { FeedSheet } from "./feed-sheet";
import { Promised } from "./promise";

/** What comes before a full track: the promise, once, or how long there is to wait. */
export function FullTrackSheet({
  access,
  open,
  onClose,
  onAgreed,
}: {
  access: FullTrackAccess;
  open: boolean;
  onClose: () => void;
  onAgreed: () => void;
}) {
  const t = useTranslations("pool.feed.full");
  if (access.state === "open") return null;
  const { state } = access;
  return (
    <FeedSheet open={open} onClose={onClose} title={t(`${state}.title`)}>
      {state === "promise" ? (
        <Promised onAgreed={onAgreed} />
      ) : (
        <p>{t.rich(`${state}.text`, { time: () => <DeviceTime at={access.until} /> })}</p>
      )}
    </FeedSheet>
  );
}
