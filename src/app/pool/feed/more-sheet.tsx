"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { PixelIcon, type PixelIconName } from "@/components/pixel/icons";
import { ReportForm, type ReportState } from "@/components/pool/report-form";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { FeedTrack } from "@/server/services/pool-feed";
import { reportTrackAction } from "../actions";
import { AskForDownload } from "./ask-for-download";
import { FeedSheet } from "./feed-sheet";

function Share({ track }: { track: FeedTrack }) {
  const t = useTranslations("pool.feed.share");
  const [copied, setCopied] = useState<boolean | null>(null);
  const copy = useRef<HTMLButtonElement>(null);
  const link = useRef<HTMLParagraphElement>(null);
  useEffect(() => copy.current?.focus(), []);
  // Neither the title nor the artist: whoever gets the link has no account yet.
  const url = `${window.location.origin}/pool?track=${track.entryId}`;
  const onCopy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      // Refused, or a browser without it: the link is marked, ready to be copied by hand.
      if (link.current) window.getSelection()?.selectAllChildren(link.current);
      setCopied(false);
    }
  };
  return (
    <section className="flex flex-col items-start gap-3">
      <p ref={link} className="w-full border bg-background p-3 text-sm wrap-anywhere">
        {url}
      </p>
      <div className="flex flex-wrap gap-3">
        <Button ref={copy} type="button" onClick={() => void onCopy()}>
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
      <p role="status" className={cn("text-sm empty:hidden", copied && "text-success")}>
        {copied === null ? null : t(copied ? "copied" : "copyFailed")}
      </p>
      <p className="text-sm text-muted-foreground">{t("text")}</p>
    </section>
  );
}

const ROW =
  "grid min-h-14 w-full grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4 py-3 text-start";
const PRESS =
  "hover:text-primary-ink focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none";

function Words({ icon, hint, children }: { icon: PixelIconName; hint?: string; children: string }) {
  return (
    <>
      <PixelIcon name={icon} className="size-5" />
      <span>{children}</span>
      {hint ? <span className="col-start-2 text-sm text-muted-foreground">{hint}</span> : null}
    </>
  );
}

/** Saves the track for this listener alone. It stays in the window, which says what happened. */
function KeepRow({ kept, onKeep }: { kept: boolean; onKeep: (on: boolean) => Promise<boolean> }) {
  const t = useTranslations("pool.feed");
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const press = async () => {
    // A second press while the first is on its way would be lost.
    if (saving) return;
    setSaving(true);
    setFailed(false);
    setFailed(!(await onKeep(!kept)));
    setSaving(false);
  };
  return (
    <li>
      <button
        type="button"
        aria-pressed={kept}
        aria-describedby="keep-hint"
        aria-disabled={saving}
        onClick={() => void press()}
        className={cn(ROW, PRESS, kept && "text-success")}
      >
        <PixelIcon name={kept ? "check" : "plus"} className="size-5" />
        <span>{t("keep")}</span>
      </button>
      <p
        id="keep-hint"
        role="status"
        className={cn(
          "-mt-3 ps-9 pb-3 text-sm",
          failed ? "text-destructive" : "text-muted-foreground",
        )}
      >
        {t(failed ? "keepFailed" : kept ? "keptHint" : "keepHint")}
      </p>
    </li>
  );
}

type Place = "share" | "ask" | "report";

/**
 * Behind "More": one row for each thing to do. Share, the question for a
 * download and a report have a place of their own, with a way back.
 */
export function MoreSheet({
  track,
  open,
  onClose,
  onHide,
  onKeep,
  listenerName,
  onAnswer,
  onDownload,
  onReported,
}: {
  track: FeedTrack;
  open: boolean;
  onClose: () => void;
  /** Null where a track cannot be taken out. */
  onHide: (() => void) | null;
  /** Says whether it was saved. */
  onKeep: (on: boolean) => Promise<boolean>;
  listenerName: string;
  onAnswer: (state: "asked" | "open", waited: boolean) => void;
  onDownload: () => void;
  onReported: () => void;
}) {
  const t = useTranslations("pool.feed");
  const tReport = useTranslations("pool.report");
  const [place, setPlace] = useState<Place | null>(null);
  const rows = useRef<HTMLUListElement>(null);
  const cameFrom = useRef<Place | null>(null);
  // Back at the rows, the keyboard stands where it was. That row may be gone by now.
  useEffect(() => {
    if (place !== null || cameFrom.current === null) return;
    const row = rows.current?.querySelector<HTMLElement>(`[data-place=${cameFrom.current}]`);
    (row ?? rows.current?.querySelector<HTMLElement>("button, a"))?.focus();
    cameFrom.current = null;
  }, [place]);
  const back = () => {
    cameFrom.current = place;
    setPlace(null);
  };
  const row = (to: Place, icon: PixelIconName, words: string, hint?: string): ReactNode => (
    <li>
      <button
        type="button"
        data-place={to}
        onClick={() => setPlace(to)}
        className={cn(ROW, PRESS, to === "report" && "text-destructive")}
      >
        <Words icon={icon} {...(hint ? { hint } : {})}>
          {words}
        </Words>
      </button>
    </li>
  );
  const titles: Record<Place, string> = {
    share: t("share.title", { track: track.title }),
    ask: t("download.askTitle", { track: track.title }),
    report: tReport("title.track"),
  };
  const { download } = track;
  // Told from here and not from the form, which may be closed when the answer comes.
  const report = async (state: ReportState, formData: FormData) => {
    const answer = await reportTrackAction(track.entryId, state, formData);
    if (answer.status === "sent" || (answer.status === "error" && answer.problem === "already")) {
      onReported();
    }
    return answer;
  };

  return (
    <FeedSheet
      open={open}
      onClose={onClose}
      title={place === null ? track.title : titles[place]}
      onBack={place === null ? undefined : back}
    >
      {place === "share" ? <Share track={track} /> : null}
      {place === "ask" ? (
        <AskForDownload track={track} listenerName={listenerName} onAnswer={onAnswer} />
      ) : null}
      {place === "report" ? (
        <ReportForm
          action={report}
          title={track.title}
          // What the form says comes from its answer, which the row learns of a moment before.
          reported={false}
          onCancel={back}
        />
      ) : null}
      {place === null && (track.version || track.artist) ? (
        // In the feed, a long one is cut after two lines.
        <p className="-mt-3 wrap-anywhere text-muted-foreground">
          {track.version ? <span className="block">{track.version}</span> : null}
          {track.artist ? <span className="block">{track.artist}</span> : null}
        </p>
      ) : null}
      {place === null ? (
        <ul ref={rows} className="flex flex-col divide-y border-t">
          {track.own ? (
            <li>
              {/* Closed on the way: Next.js keeps the feed as it was for the way back. */}
              <Link
                href={`/tracks/${track.own.trackId}`}
                onClick={onClose}
                className={cn(ROW, PRESS)}
              >
                <Words icon="bars" hint={t("ownHint")}>
                  {t("own")}
                </Words>
              </Link>
            </li>
          ) : null}
          {download?.state === "open" ? (
            <li>
              <button type="button" onClick={onDownload} className={cn(ROW, PRESS)}>
                <Words icon="download" hint={t("download.format", { format: download.format })}>
                  {t("download.button")}
                </Words>
              </button>
            </li>
          ) : null}
          {download?.state === "ask"
            ? row("ask", "download", t("download.ask"), t("download.askHint"))
            : null}
          {download?.state === "asked" ? (
            <li className={ROW}>
              <Words icon="download" hint={t("download.askedHint")}>
                {t("download.askedRow")}
              </Words>
            </li>
          ) : null}
          {track.own ? null : <KeepRow kept={track.kept} onKeep={onKeep} />}
          {row("share", "share", t("share.button"))}
          {track.own || onHide === null ? null : (
            <li>
              <button type="button" onClick={onHide} className={cn(ROW, PRESS)}>
                <Words icon="hide" hint={t("hideHint")}>
                  {t("hide")}
                </Words>
              </button>
            </li>
          )}
          {track.own ? null : track.reported ? (
            <li className={ROW}>
              <Words icon="flag">{tReport("errors.already")}</Words>
            </li>
          ) : (
            row("report", "flag", tReport("button"), tReport("private.track"))
          )}
        </ul>
      ) : null}
    </FeedSheet>
  );
}
