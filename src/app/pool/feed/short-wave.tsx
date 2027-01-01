"use client";

import { useTranslations } from "next-intl";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { WaveformCanvas } from "@/components/audio/waveform-canvas";
import { cn } from "@/lib/utils";
import { formatPlayTime } from "@/server/domain/audio";
import type { FeedTrack } from "@/server/services/pool-feed";
import styles from "./feed.module.css";
import { theSound, useSoundPosition } from "./the-sound";

const SEEK_STEP_MS = 5000;
const OPENS_IN_MS = 340;

/** From 0, the short alone, to 1, the whole track. It moves there when that changes. */
function useOpening(full: boolean): number {
  const [open, setOpen] = useState(full ? 1 : 0);
  const shown = useRef(open);
  useEffect(() => {
    const [from, to] = [shown.current, full ? 1 : 0];
    if (from === to) return;
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const startedAt = performance.now();
    let frame = requestAnimationFrame(function next(now) {
      const share = calm ? 1 : Math.min(1, (now - startedAt) / OPENS_IN_MS);
      shown.current = from + (to - from) * (1 - (1 - share) ** 3);
      setOpen(shown.current);
      if (share < 1) frame = requestAnimationFrame(next);
    });
    return () => cancelAnimationFrame(frame);
  }, [full]);
  return open;
}

/**
 * The waveform of a slide. It shows the 45 seconds of the short, and opens to
 * the whole track when somebody asks for that. The place is always one in the
 * whole track; what is read to people counts from where the waveform begins.
 */
export function ShortWave({
  track,
  full,
  playing,
}: {
  track: FeedTrack;
  full: boolean;
  playing: boolean;
}) {
  const t = useTranslations("player");
  const positionMs = useSoundPosition(track, playing);
  const [dragMs, setDragMs] = useState<number | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const open = useOpening(full);

  const shortFrom = track.clip.startSeconds * 1000;
  const shortTo = shortFrom + track.clip.seconds * 1000;
  const lengthMs = Math.max(track.durationMs ?? 0, shortTo);
  const fromMs = shortFrom * (1 - open);
  const toMs = shortTo + (lengthMs - shortTo) * open;
  const { peaks } = track;
  const window = useMemo(() => {
    if (peaks === null) return null;
    const at = (ms: number) => Math.round((ms / lengthMs) * peaks.length);
    return peaks.slice(at(fromMs), Math.max(at(fromMs) + 1, at(toMs)));
  }, [peaks, lengthMs, fromMs, toMs]);

  const placeMs = Math.min(toMs, Math.max(fromMs, dragMs ?? positionMs));
  const [begin, end] = full ? [0, lengthMs] : [shortFrom, shortTo];
  const passed = Math.min(end, Math.max(begin, dragMs ?? positionMs)) - begin;
  const current = formatPlayTime(passed);
  const total = formatPlayTime(end - begin);

  const seekTo = (ms: number) =>
    // Just before the end, which would begin the short again or end the track.
    theSound().seek(Math.min(end - 100, Math.max(begin, ms)) / 1000);
  const placeAt = (event: PointerEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const share = box.width === 0 ? 0 : (event.clientX - box.left) / box.width;
    return begin + Math.min(1, Math.max(0, share)) * (end - begin);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const moves: Record<string, number> = {
      ArrowRight: begin + passed + SEEK_STEP_MS,
      ArrowUp: begin + passed + SEEK_STEP_MS,
      ArrowLeft: begin + passed - SEEK_STEP_MS,
      ArrowDown: begin + passed - SEEK_STEP_MS,
      Home: begin,
      End: end,
    };
    const target = moves[event.key];
    if (target === undefined) return;
    // The feed itself moves on with the arrows.
    event.preventDefault();
    event.stopPropagation();
    seekTo(target);
  };

  return (
    // Two parts of the slide's own grid: the time has its place next to "Full track".
    <div dir="ltr" className="contents">
      <div
        role="slider"
        tabIndex={0}
        aria-label={t("position", { track: track.title })}
        aria-valuemin={0}
        aria-valuemax={Math.round((end - begin) / 1000)}
        aria-valuenow={Math.round(passed / 1000)}
        aria-valuetext={t("positionText", { current, total })}
        // A press leaves the focus where it was, so that the arrow keys go on to the next track.
        onMouseDown={(event) => event.preventDefault()}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          setDragMs(placeAt(event));
        }}
        onPointerMove={(event) => {
          const place = placeAt(event);
          setHover(event.pointerType === "mouse" ? (place - begin) / (end - begin) : null);
          if (dragMs !== null) setDragMs(place);
        }}
        onPointerUp={(event) => {
          if (dragMs === null) return;
          setDragMs(null);
          seekTo(placeAt(event));
        }}
        // A finger that moves up or down swipes, and does not seek.
        onPointerCancel={() => setDragMs(null)}
        onPointerLeave={() => setHover(null)}
        onKeyDown={onKeyDown}
        className="min-w-0 cursor-pointer touch-pan-y rounded-sm focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
      >
        <WaveformCanvas
          peaks={window}
          progress={(placeMs - fromMs) / (toMs - fromMs)}
          hover={hover}
          className="h-11 @3xl/feed:h-16"
        />
      </div>
      <p
        aria-hidden
        className={cn(styles.time, "font-pixel text-sm text-muted-foreground tabular-nums")}
      >
        <span className="text-base text-foreground">{current}</span> / {total}
      </p>
    </div>
  );
}
