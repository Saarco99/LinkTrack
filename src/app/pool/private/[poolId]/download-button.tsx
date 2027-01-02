"use client";

import { useTranslations } from "next-intl";
import { useEffect, useEffectEvent, useState } from "react";
import { PixelIcon } from "@/components/pixel/icons";
import { Button } from "@/components/ui/button";
import type { DownloadOffer } from "@/server/domain/pool-download";
import { CopyLine } from "../../feed/copy-progress";
import { DownloadSheet } from "../../feed/download-sheet";
import { copyInMaking, hasStarted, useDownloads } from "../../feed/use-downloads";

const SAID_MS = 8000;

/** "Download" under a track of a private pool, and how it goes once its window is closed. */
export function DownloadButton({
  placeId,
  title,
  offer,
  listenerName,
  className,
}: {
  placeId: string;
  title: string;
  offer: DownloadOffer;
  listenerName: string;
  className?: string;
}) {
  const t = useTranslations("pool.feed.download");
  const { steps, start, forget } = useDownloads("private");
  const [isOpen, setIsOpen] = useState(false);
  const step = steps.get(placeId);
  const making = copyInMaking(step);
  // One that ended after its window was closed would do so without a word.
  const ended = isOpen || making ? undefined : step;
  const came = hasStarted(ended);
  const open = () => {
    // What started before is over, and the window begins anew. What failed says why there.
    if (hasStarted(step)) forget(placeId);
    setIsOpen(true);
  };
  const forgetThis = useEffectEvent(() => forget(placeId));
  useEffect(() => {
    if (!came) return;
    const timer = setTimeout(forgetThis, SAID_MS);
    return () => clearTimeout(timer);
  }, [came]);
  return (
    <>
      {making && !isOpen ? (
        <CopyLine title={title} progress={making.preparing} onOpen={open} />
      ) : (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          aria-label={t("buttonLabel", { track: title })}
          onClick={open}
          className={className}
        >
          <PixelIcon name="download" className="size-4" />
          {t("button")}
        </Button>
      )}
      <p role="status" className="min-w-0 text-sm wrap-anywhere empty:absolute">
        {came ? t("came", { track: title }) : ended ? t("lost", { track: title }) : null}
      </p>
      {ended && !came ? (
        <>
          <Button type="button" variant="ghost" size="sm" onClick={open} className={className}>
            {t("why")}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => forget(placeId)}
            className={className}
          >
            {t("dismiss")}
          </Button>
        </>
      ) : null}
      <DownloadSheet
        title={title}
        offer={offer}
        listenerName={listenerName}
        access={{ state: "open" }}
        step={step}
        onStart={() => void start(placeId)}
        open={isOpen}
        onClose={() => {
          forget(placeId);
          setIsOpen(false);
        }}
      />
    </>
  );
}
