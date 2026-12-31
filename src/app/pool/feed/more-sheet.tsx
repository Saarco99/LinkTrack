"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { PixelIcon } from "@/components/pixel/icons";
import { ReportForm } from "@/components/pool/report-form";
import { Button } from "@/components/ui/button";
import { useHydrated } from "@/components/use-hydrated";
import type { FeedTrack } from "@/server/services/pool-feed";
import { reportTrackAction } from "../actions";
import { AskForDownload } from "./ask-for-download";
import { FeedSheet } from "./feed-sheet";

function Share({ track }: { track: FeedTrack }) {
  const t = useTranslations("pool.feed.share");
  const [copied, setCopied] = useState(false);
  const inBrowser = useHydrated();
  if (!inBrowser) return null;
  // Neither the title nor the artist: whoever gets the link has no account yet.
  const url = `${window.location.origin}/pool?track=${track.entryId}`;
  return (
    <section className="flex flex-col items-start gap-3">
      <p className="w-full border bg-background p-3 text-sm wrap-anywhere">{url}</p>
      <div className="flex flex-wrap gap-3">
        <Button
          type="button"
          onClick={() =>
            void navigator.clipboard.writeText(url).then(
              () => setCopied(true),
              () => undefined,
            )
          }
        >
          {t("copy")}
        </Button>
        {"share" in navigator ? (
          <Button
            type="button"
            variant="outline"
            onClick={() => void navigator.share({ url }).catch(() => undefined)}
          >
            {t("send")}
          </Button>
        ) : null}
      </div>
      <p role="status" className="text-sm text-success empty:hidden">
        {copied ? t("copied") : null}
      </p>
      <p className="text-sm text-muted-foreground">{t("text")}</p>
    </section>
  );
}

/** Behind "More": share, a question for a download, "Not for me" and report. */
export function MoreSheet({
  track,
  open,
  onClose,
  onHide,
  listenerName,
  onAnswer,
}: {
  track: FeedTrack;
  open: boolean;
  onClose: () => void;
  onHide: () => void;
  listenerName: string;
  onAnswer: (state: "asked" | "open") => void;
}) {
  const t = useTranslations("pool.feed");
  return (
    <FeedSheet open={open} onClose={onClose} title={track.title}>
      <Share track={track} />
      {track.download === null || track.download.state === "open" ? null : (
        <AskForDownload track={track} listenerName={listenerName} onAnswer={onAnswer} />
      )}
      {track.own ? null : (
        <>
          <button
            type="button"
            onClick={onHide}
            className="grid min-h-14 shrink-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4 border-y py-3 text-start hover:text-primary-ink focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
          >
            <PixelIcon name="hide" className="size-5" />
            <span>{t("hide")}</span>
            <span className="col-start-2 text-sm text-muted-foreground">{t("hideHint")}</span>
          </button>
          <ReportForm
            action={reportTrackAction.bind(null, track.entryId)}
            title={track.title}
            reported={track.reported}
          />
        </>
      )}
    </FeedSheet>
  );
}
