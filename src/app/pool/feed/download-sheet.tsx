"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef } from "react";
import { DeviceTime } from "@/components/device-time";
import { Button } from "@/components/ui/button";
import type { FullTrackAccess } from "@/server/domain/pool-full-track";
import type { DownloadOffer } from "@/server/services/pool-downloads";
import type { FeedTrack } from "@/server/services/pool-feed";
import { CopyProgress } from "./copy-progress";
import { FeedSheet } from "./feed-sheet";
import { Promised } from "./promise";
import { copyInMaking, type DownloadStep } from "./use-downloads";

/**
 * Before a download: that the artist sees the name, and that the copy carries
 * a mark. Then the copy is made and starts. Closed meanwhile, the download
 * still comes (`useDownloads`).
 */
export function DownloadSheet({
  track,
  offer,
  listenerName,
  access: accessBefore,
  step,
  onStart,
  open,
  onClose,
  onAgreed,
}: {
  track: FeedTrack;
  offer: DownloadOffer;
  listenerName: string;
  /** What the page knew about full tracks; the first day and the promise are the same here. */
  access: FullTrackAccess;
  /** Undefined until they press Download. */
  step: DownloadStep | undefined;
  onStart: () => void;
  open: boolean;
  onClose: () => void;
  /** They gave the promise, which opens full tracks too. */
  onAgreed: () => void;
}) {
  const t = useTranslations("pool.feed.download");
  const file = typeof step === "object" && "file" in step ? step.file : null;
  const making = copyInMaking(step);
  const refused = typeof step === "object" && "refused" in step ? step.refused : null;
  // Full tracks of today used up say nothing about downloads.
  const known: FullTrackAccess =
    accessBefore.state === "used_up" ? { state: "open" } : accessBefore;
  const access = refused ?? known;
  const says = useRef<HTMLDivElement>(null);
  const isDone = file !== null || step === "gone" || access.state === "used_up";
  // The button is gone then, and the focus with it.
  useEffect(() => {
    if (isDone) says.current?.focus();
  }, [isDone]);

  return (
    <FeedSheet open={open} onClose={onClose} title={t("title", { track: track.title })}>
      {access.state === "promise" ? (
        <Promised onAgreed={onAgreed} />
      ) : (
        <>
          {access.state === "open" && step !== "gone" ? (
            <>
              <p>{t("name", { name: listenerName })}</p>
              {offer.marked ? <p>{t("marked")}</p> : null}
              <p className="text-sm text-muted-foreground">
                {t("format", { format: offer.format })}
              </p>
              {file !== null ? null : (
                <Button
                  type="button"
                  pending={making !== null}
                  onClick={onStart}
                  className="self-start"
                >
                  {t("start")}
                </Button>
              )}
            </>
          ) : null}
          <div ref={says} role="status" tabIndex={-1} className="outline-none empty:hidden">
            {access.state !== "open"
              ? t.rich(access.state, { time: () => <DeviceTime at={access.until} /> })
              : making !== null
                ? t("preparing")
                : file !== null
                  ? t("started")
                  : typeof step === "string"
                    ? t(step)
                    : null}
          </div>
          {making !== null ? <CopyProgress progress={making.preparing} /> : null}
          {file !== null ? (
            <p className="text-sm">
              {t.rich("again", {
                link: (words) => (
                  <a
                    href={file}
                    download=""
                    className="inline-flex min-h-11 items-center underline underline-offset-4"
                  >
                    {words}
                  </a>
                ),
              })}
            </p>
          ) : null}
        </>
      )}
    </FeedSheet>
  );
}
