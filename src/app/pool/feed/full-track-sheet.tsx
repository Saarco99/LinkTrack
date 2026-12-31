"use client";

import { useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { DeviceTime } from "@/components/device-time";
import { Button } from "@/components/ui/button";
import type { FullTrackAccess } from "@/server/domain/pool-full-track";
import { agreeToPromiseAction } from "../actions";
import { FeedSheet } from "./feed-sheet";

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
  const [failed, setFailed] = useState(false);
  const [saving, startSaving] = useTransition();
  if (access.state === "open") return null;
  const { state } = access;
  const agree = () =>
    startSaving(async () => {
      const saved = await agreeToPromiseAction().catch(() => false);
      setFailed(!saved);
      if (saved) onAgreed();
    });
  return (
    <FeedSheet open={open} onClose={onClose} title={t(`${state}.title`)}>
      {state === "promise" ? (
        <>
          <p>{t("promise.why")}</p>
          <p className="border-s-4 border-primary bg-background p-4 text-lg">
            {t("promise.words")}
          </p>
          <Button type="button" onClick={agree} disabled={saving} className="self-start">
            {t("promise.agree")}
          </Button>
          <p role="alert" className="text-sm text-destructive empty:hidden">
            {failed ? t("promise.failed") : null}
          </p>
          <p className="text-sm text-muted-foreground">{t("promise.once")}</p>
        </>
      ) : (
        <p>{t.rich(`${state}.text`, { time: () => <DeviceTime at={access.until} /> })}</p>
      )}
    </FeedSheet>
  );
}
