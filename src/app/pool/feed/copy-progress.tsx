"use client";

import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";
import type { CopyProgress as Progress } from "@/server/services/copy-line";

/** How far it is, as the server says. Empty while it has not said anything. */
function Bar({ progress, className }: { progress: Progress | null; className?: string }) {
  return (
    <span aria-hidden className={cn("block h-2 w-full border border-current", className)}>
      <span
        className="block h-full bg-current motion-safe:transition-[width] motion-safe:duration-1000 motion-safe:ease-linear"
        style={{ width: `${progress?.percent ?? 0}%` }}
      />
    </span>
  );
}

/** In steps, so that the number does not jump with every answer. */
function useTimeLeft(progress: Progress | null): string | null {
  const t = useTranslations("pool.feed.download");
  if (progress === null) return null;
  const { secondsLeft: seconds } = progress;
  if (seconds <= 5) return t("fewSeconds");
  if (seconds <= 60) return t("seconds", { count: Math.ceil(seconds / 5) * 5 });
  return t("minutes", { count: Math.ceil(seconds / 60) });
}

/** In the window: the bar, how long it will take, and how many copies are made first. */
export function CopyProgress({ progress }: { progress: Progress | null }) {
  const t = useTranslations("pool.feed.download");
  const left = useTimeLeft(progress);
  const ahead = progress?.ahead ?? 0;
  return (
    <div className="flex flex-col gap-2">
      <div
        role="progressbar"
        aria-label={t("copy")}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={progress?.percent}
        aria-valuetext={left ?? undefined}
        className="text-primary-ink"
      >
        <Bar progress={progress} />
      </div>
      <p className="min-h-5 text-sm text-muted-foreground">
        {ahead > 0 ? `${t("ahead", { count: ahead })} ` : null}
        {left}
      </p>
    </div>
  );
}

/** Over the feed once the window is closed, until the download comes. A press opens the window again. */
export function CopyLine({
  title,
  progress,
  onOpen,
}: {
  title: string;
  progress: Progress | null;
  onOpen: () => void;
}) {
  const t = useTranslations("pool.feed.download");
  const left = useTimeLeft(progress);
  return (
    <button
      type="button"
      onClick={onOpen}
      className="pointer-events-auto flex min-h-11 w-72 max-w-full flex-col justify-center gap-1.5 bg-foreground px-4 py-2 text-start text-sm text-background focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
    >
      <span className="truncate">{t("making", { track: title })}</span>
      <Bar progress={progress} className="h-1.5" />
      {left ? <span className="text-xs">{left}</span> : null}
    </button>
  );
}
