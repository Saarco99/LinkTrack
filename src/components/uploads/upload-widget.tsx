"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { PixelIcon } from "@/components/pixel/icons";
import { Button } from "@/components/ui/button";
import { byteSizeLabel } from "@/lib/byte-size";
import { cn } from "@/lib/utils";
import { canRetry, isRunning, uploadNews, type Upload } from "@/server/domain/upload-queue";
import { uploads, useUploads } from "./uploads";

/** Read by globals.css, so the page and its bars stay clear of the widget. */
const SPACE_VARIABLE = "--upload-space";
const SPACE_GAP_PX = 16;
/** How long "Uploaded" stays when nobody points at it. */
const DONE_MS = 8000;

const trackHref = (trackId: string) => `/tracks/${trackId}`;

/**
 * The artist's uploads, on every app page: above the tab bar and the small
 * player on phones, in the free part of the sidebar on wide screens.
 */
export function UploadWidget({ userId }: { userId: string }) {
  const t = useTranslations("uploads");
  const pathname = usePathname();
  const aside = useRef<HTMLElement>(null);
  const all = useUploads();
  // The track's own page says what went wrong right under its upload box.
  const shown = all.filter(
    (upload) => upload.phase !== "failed" || pathname !== trackHref(upload.trackId),
  );
  const visible = shown.length > 0;

  useEffect(() => uploads.claim(userId), [userId]);

  useEffect(() => {
    const root = document.documentElement;
    const element = aside.current;
    if (!visible || !element) return;
    const observer = new ResizeObserver(() =>
      root.style.setProperty(SPACE_VARIABLE, `${element.offsetHeight + SPACE_GAP_PX}px`),
    );
    observer.observe(element);
    return () => {
      observer.disconnect();
      root.style.removeProperty(SPACE_VARIABLE);
    };
  }, [visible]);

  const done = all.filter((upload) => upload.phase === "done").map((upload) => upload.id);
  const doneKey = done.join(" ");
  useEffect(() => {
    if (doneKey === "") return;
    const timer = setInterval(() => {
      if (aside.current?.matches(":hover, :focus-within")) return;
      for (const id of doneKey.split(" ")) uploads.remove(Number(id));
    }, DONE_MS);
    return () => clearInterval(timer);
  }, [doneKey]);

  return (
    <>
      <UploadNews />
      {visible ? (
        <aside
          ref={aside}
          aria-label={t("label")}
          className="animate-rise fixed inset-x-2 bottom-[calc(4.25rem+env(safe-area-inset-bottom)+var(--mini-player-space,0px))] z-30 flex max-h-[40dvh] flex-col gap-2 overflow-y-auto pixel-box border bg-card p-2 md:start-3 md:end-auto md:bottom-20 md:w-[13.5rem] md:p-2.5"
        >
          <ul className="flex flex-col gap-3">
            {shown.map((upload) => (
              <UploadRow key={upload.id} upload={upload} />
            ))}
          </ul>
          {shown.some(isRunning) ? (
            <p className="text-xs text-muted-foreground max-md:hidden">{t("keepOpen")}</p>
          ) : null}
        </aside>
      ) : null}
    </>
  );
}

/** The buttons stay small, the place to press is 44px high on a phone. */
const FINGER_ROOM =
  "relative pointer-coarse:after:absolute pointer-coarse:after:-inset-x-1 pointer-coarse:after:-inset-y-1.5 pointer-coarse:after:content-['']";

function UploadRow({ upload }: { upload: Upload }) {
  const t = useTranslations("uploads");
  const tAudio = useTranslations("tracks.audio");
  const { id, phase, percent, error, trackTitle: track } = upload;
  const status = {
    waiting: t("waiting"),
    sending: t("percent", { percent }),
    finishing: t("finishing"),
    done: t("done"),
    failed: t("failed"),
  }[phase];

  return (
    <li className="flex flex-col gap-1.5">
      <div className="flex items-center gap-2">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <div className="flex items-center gap-2">
            <Link
              href={trackHref(upload.trackId)}
              dir="auto"
              className="tap-room min-w-0 flex-1 truncate font-pixel text-xs hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              {track}
            </Link>
            <span
              className={cn(
                "flex shrink-0 items-center gap-1 font-pixel text-[0.65rem] text-muted-foreground tabular-nums",
                phase === "done" && "text-success",
                phase === "failed" && "text-destructive",
              )}
            >
              {phase === "done" ? <PixelIcon name="check" className="size-3" /> : null}
              {status}
            </span>
          </div>
          {/* Phones have no height to spare, so the hint stands beside the button. */}
          {phase === "sending" || phase === "finishing" ? (
            <p className="text-xs text-muted-foreground md:hidden">{t("keepOpen")}</p>
          ) : null}
        </div>
        {phase === "waiting" || phase === "sending" ? (
          <Button
            variant="outline"
            size="xs"
            className={cn("max-md:h-8", FINGER_ROOM)}
            aria-label={t("cancelLabel", { track })}
            onClick={() => uploads.remove(id)}
          >
            {t("cancel")}
          </Button>
        ) : null}
        {phase === "done" || phase === "failed" ? (
          <Button
            variant="ghost"
            size="icon-xs"
            className={cn("max-md:size-8", FINGER_ROOM)}
            aria-label={t("closeLabel", { track })}
            title={t("close")}
            onClick={() => uploads.remove(id)}
          >
            <PixelIcon name="close" />
          </Button>
        ) : null}
      </div>
      {phase === "sending" || phase === "finishing" ? (
        <UploadBar upload={upload} label={t("progress", { track })} className="h-1.5" />
      ) : null}
      {phase === "failed" && error ? (
        <>
          <p className="text-xs text-destructive">
            {tAudio(`errors.${error}`, { limit: byteSizeLabel(upload.limitBytes ?? 0) })}
          </p>
          {canRetry(upload) ? (
            <Button
              variant="outline"
              size="xs"
              className={cn("self-start max-md:h-8", FINGER_ROOM)}
              aria-label={t("retryLabel", { track })}
              onClick={() => uploads.retry(id)}
            >
              {t("retry")}
            </Button>
          ) : null}
        </>
      ) : null}
    </li>
  );
}

export function UploadBar({
  upload,
  label,
  className,
}: {
  upload: Upload;
  label: string;
  className?: string;
}) {
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={upload.percent}
      className={cn(
        "border bg-background text-foreground",
        upload.phase === "finishing" && "busy-bar",
        className,
      )}
    >
      <div
        className="h-full bg-primary motion-safe:transition-[width] motion-safe:duration-300"
        style={{ width: `${upload.percent}%` }}
      />
    </div>
  );
}

/** Says once that an upload started, finished or failed, and shows the new file on open pages. */
function UploadNews() {
  const t = useTranslations("uploads.news");
  const router = useRouter();
  const pathname = usePathname();
  const [message, setMessage] = useState("");

  useEffect(() => {
    let before = uploads.getUploads();
    return uploads.subscribe(() => {
      const after = uploads.getUploads();
      const news = uploadNews(before, after);
      before = after;
      if (news.some(({ kind }) => kind === "done")) router.refresh();
      const words = news
        // The track's own page has an alert with the reason.
        .filter(({ kind, upload }) => kind !== "failed" || pathname !== trackHref(upload.trackId))
        .map(({ kind, upload }) => t(kind, { track: upload.trackTitle }));
      if (words.length > 0) setMessage(words.join(" "));
    });
  }, [pathname, router, t]);

  return (
    <p aria-live="polite" className="sr-only">
      {message}
    </p>
  );
}
