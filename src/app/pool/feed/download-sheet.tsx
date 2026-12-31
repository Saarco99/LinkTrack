"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { DeviceTime } from "@/components/device-time";
import { Button } from "@/components/ui/button";
import type { FullTrackAccess } from "@/server/domain/pool-full-track";
import type { DownloadOffer } from "@/server/services/pool-downloads";
import type { FeedTrack } from "@/server/services/pool-feed";
import { downloadAccessAction } from "../actions";
import { FeedSheet } from "./feed-sheet";
import { Promised } from "./promise";

type Step =
  | "ready"
  | "preparing"
  | { file: string }
  /** What went wrong; the button is there to try again. */
  | "not_prepared"
  | "failed"
  | "gone";

/** The browser keeps the page: the answer is a file, and one that fails is no new page. */
function save(file: string) {
  const link = document.createElement("a");
  link.href = file;
  link.download = "";
  link.click();
}

/**
 * Before a download: that the artist sees the name, and that the copy carries
 * a mark. Then it makes the copy and starts it. Closed meanwhile, the download
 * still comes. Give it the track's id as its key, so that a late answer never
 * shows on another track.
 */
export function DownloadSheet({
  track,
  offer,
  listenerName,
  access: accessBefore,
  open,
  onClose,
  onAgreed,
}: {
  track: FeedTrack;
  offer: DownloadOffer;
  listenerName: string;
  /** What the page knew about full tracks; the first day and the promise are the same here. */
  access: FullTrackAccess;
  open: boolean;
  onClose: () => void;
  /** They gave the promise, which opens full tracks too. */
  onAgreed: () => void;
}) {
  const t = useTranslations("pool.feed.download");
  // Full tracks of today used up say nothing about downloads.
  const [access, setAccess] = useState<FullTrackAccess>(
    accessBefore.state === "used_up" ? { state: "open" } : accessBefore,
  );
  const [step, setStep] = useState<Step>("ready");
  const says = useRef<HTMLDivElement>(null);
  const isDone = typeof step === "object" || step === "gone" || access.state === "used_up";
  // The button is gone then, and the focus with it.
  useEffect(() => {
    if (isDone) says.current?.focus();
  }, [isDone]);

  const start = async () => {
    if (step === "preparing") return;
    setStep("preparing");
    try {
      const response = await fetch(`/pool/tracks/${track.entryId}/download`, { method: "POST" });
      if (response.ok) {
        const { location } = (await response.json()) as { location: string };
        setStep({ file: location });
        save(location);
      } else if (response.status === 404) {
        // The answer is the same for every reason; their own account's is asked for here.
        const now = await downloadAccessAction(track.entryId);
        if (now) setAccess(now);
        setStep(now === null ? "gone" : now.state === "open" ? "failed" : "ready");
      } else setStep(response.status === 503 ? "not_prepared" : "failed");
    } catch {
      setStep("failed");
    }
  };

  return (
    <FeedSheet open={open} onClose={onClose} title={t("title", { track: track.title })}>
      {access.state === "promise" ? (
        <Promised
          onAgreed={() => {
            setAccess({ state: "open" });
            onAgreed();
          }}
        />
      ) : (
        <>
          {access.state === "open" && step !== "gone" ? (
            <>
              <p>{t("name", { name: listenerName })}</p>
              {offer.marked ? <p>{t("marked")}</p> : null}
              <p className="text-sm text-muted-foreground">
                {t("format", { format: offer.format })}
              </p>
              {typeof step === "object" ? null : (
                <Button
                  type="button"
                  pending={step === "preparing"}
                  onClick={() => void start()}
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
              : typeof step === "object"
                ? t("started")
                : step === "ready"
                  ? null
                  : t(step)}
          </div>
          {typeof step === "object" ? (
            <p className="text-sm">
              {t.rich("again", {
                link: (words) => (
                  <a
                    href={step.file}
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
