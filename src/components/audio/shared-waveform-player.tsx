"use client";

import { useTranslations } from "next-intl";
import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { PixelEqualizer } from "@/components/pixel/equalizer";
import { bestMomentInside } from "@/lib/best-moment";
import { cn } from "@/lib/utils";
import { formatPlayTime } from "@/server/domain/audio";
import { sameUpload } from "@/server/domain/stream-copy";
import {
  usePlayerPosition,
  type AppPlayer,
  type PlayerQueueTrack,
  type StartOnJump,
} from "./player-context";
import { PlayButton } from "./play-button";
import type { WaveformPlayerProps } from "./waveform-player";
import { WaveformCanvas } from "./waveform-canvas";

const SEEK_STEP_MS = 5000;

export function SharedWaveformPlayer({
  src,
  title,
  peaks,
  trackId,
  artworkUrl,
  queue = [],
  durationMs: knownDurationMs,
  size = "full",
  highlightSeconds = null,
  highlightLabel,
  className,
  player,
}: WaveformPlayerProps & { player: AppPlayer }) {
  const t = useTranslations("player");
  const draggingRef = useRef(false);
  const [hover, setHover] = useState<number | null>(null);

  const currentTrack: PlayerQueueTrack = {
    id: trackId ?? src,
    href: trackId ? `/tracks/${trackId}` : "/tracks",
    src,
    title,
    artworkUrl: artworkUrl ?? null,
    peaks,
    durationMs: knownDurationMs,
  };
  const queueItems = queue.some((item) => item.id === currentTrack.id) ? queue : [currentTrack];
  const queueIndex = Math.max(
    0,
    queueItems.findIndex((item) => item.id === currentTrack.id),
  );
  // A replaced upload keeps its track id but gets a new src: that is a different file.
  const isCurrent =
    player.track?.id === currentTrack.id && sameUpload(player.track.src, currentTrack.src);
  const isPlaying = isCurrent && player.isPlaying;
  const durationMs = isCurrent ? player.durationMs : (knownDurationMs ?? 0);
  const positionMs = usePlayerPosition(player.position, isCurrent);
  const progress = durationMs > 0 ? Math.min(1, positionMs / durationMs) : 0;
  const total = durationMs > 0 ? formatPlayTime(durationMs) : "–:––";
  const current = formatPlayTime(positionMs);
  const compact = size === "compact";

  const toggle = () => {
    if (isCurrent) player.togglePlayback();
    else player.playTrack(currentTrack, queueItems, queueIndex);
  };

  const fractionAt = (event: PointerEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width === 0) return 0;
    const fraction = (event.clientX - box.left) / box.width;
    const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
    return Math.min(1, Math.max(0, rtl ? 1 - fraction : fraction));
  };

  const seek = (position: number, start: StartOnJump) => {
    player.seekTrack(currentTrack, queueItems, queueIndex, position, start);
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    draggingRef.current = true;
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const fraction = fractionAt(event);
    setHover(fraction);
    if (draggingRef.current) seek(fraction * durationMs, "other");
  };

  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    seek(fractionAt(event) * durationMs, "other");
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
    const forward = rtl ? "ArrowLeft" : "ArrowRight";
    const back = rtl ? "ArrowRight" : "ArrowLeft";
    const moves: Record<string, number> = {
      [forward]: positionMs + SEEK_STEP_MS,
      [back]: positionMs - SEEK_STEP_MS,
      ArrowUp: positionMs + SEEK_STEP_MS,
      ArrowDown: positionMs - SEEK_STEP_MS,
      Home: 0,
      End: durationMs,
    };
    const target = moves[event.key];
    if (target !== undefined) {
      event.preventDefault();
      seek(target, "never");
    } else if (event.key === " " || event.key === "Enter") {
      event.preventDefault();
      toggle();
    }
  };

  return (
    <div className={cn("flex flex-col gap-2", className)}>
      <div className="flex items-center gap-3">
        <PlayButton
          label={t(isPlaying ? "pause" : "play", { track: title })}
          playing={isPlaying}
          compact={compact}
          onClick={toggle}
        />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div
            role="slider"
            tabIndex={0}
            aria-label={t("position", { track: title })}
            aria-valuemin={0}
            aria-valuemax={Math.round(durationMs / 1000)}
            aria-valuenow={Math.round(positionMs / 1000)}
            aria-valuetext={t("positionText", { current, total })}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerLeave={() => setHover(null)}
            onKeyDown={onKeyDown}
            className="relative cursor-pointer touch-none rounded-sm focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
          >
            <WaveformCanvas
              peaks={peaks ?? (isCurrent ? (player.track?.peaks ?? null) : null)}
              progress={progress}
              hover={hover}
              className={compact ? "h-10" : "h-20"}
            />
          </div>
          <div className="flex justify-between font-pixel text-xs text-muted-foreground tabular-nums">
            <span className="flex items-center gap-2">
              {current}
              {isPlaying ? <PixelEqualizer /> : null}
            </span>
            <span>{total}</span>
          </div>
        </div>
      </div>
      {player.failed && isCurrent ? (
        <p role="alert" className="text-sm text-destructive">
          {t("error")}
        </p>
      ) : null}
      {highlightSeconds !== null &&
      highlightLabel &&
      bestMomentInside(highlightSeconds, durationMs) ? (
        <div>
          <button
            type="button"
            onClick={() => seek(highlightSeconds * 1000, "always")}
            className="rounded-full border px-3 py-1 text-sm pointer-coarse:min-h-11 hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
          >
            {t("bestMoment", { time: highlightLabel })}
          </button>
        </div>
      ) : null}
    </div>
  );
}
