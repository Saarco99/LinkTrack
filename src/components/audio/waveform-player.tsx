"use client";

import { Pause, Play } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import { cn } from "@/lib/utils";
import { barHeights, formatPlayTime } from "@/server/domain/audio";

/** Hooks for listen tracking; positions and lengths in milliseconds. */
export interface PlaybackEvents {
  onPlay?: (positionMs: number) => void;
  onProgress?: (positionMs: number, durationMs: number) => void;
  onSeek?: (positionMs: number) => void;
  onPause?: () => void;
  onEnded?: () => void;
}

interface WaveformPlayerProps extends PlaybackEvents {
  src: string;
  title: string;
  peaks: readonly number[] | null;
  /** Known up front for uploads, so the player shows the length before loading. */
  durationMs: number | null;
  size?: "compact" | "full";
  /** The "best moment", in seconds. */
  highlightSeconds?: number | null;
  highlightLabel?: string;
  className?: string;
}

const BAR_WIDTH = 2;
const BAR_GAP = 1;
const SEEK_STEP_MS = 5000;

// One track plays at a time across every player on the page.
let playing: HTMLAudioElement | null = null;

function cssColor(element: Element, name: string, fallback: string): string {
  return getComputedStyle(element).getPropertyValue(name).trim() || fallback;
}

/**
 * SoundCloud-style bars: the top part above a centre line and a fainter
 * reflection below, coloured up to the play position and the hover position.
 */
function draw(
  canvas: HTMLCanvasElement,
  peaks: readonly number[] | null,
  progress: number,
  hover: number | null,
) {
  const ratio = window.devicePixelRatio || 1;
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (width === 0 || height === 0) return;
  if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
  }
  const context = canvas.getContext("2d");
  if (!context) return;
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.clearRect(0, 0, width, height);

  const played = cssColor(canvas, "--waveform-played", "#f97316");
  const unplayed = cssColor(canvas, "--waveform-unplayed", "#737373");
  const hovered = cssColor(canvas, "--waveform-hover", "#fdba74");
  const step = BAR_WIDTH + BAR_GAP;
  const bars = barHeights(peaks, Math.floor((width + BAR_GAP) / step));
  const top = height * 0.7;
  const bottom = height - top - 1;

  bars.forEach((bar, index) => {
    const x = index * step;
    const at = (x + BAR_WIDTH / 2) / width;
    context.fillStyle =
      at <= progress ? played : hover !== null && at <= hover ? hovered : unplayed;
    const up = Math.max(1, bar * top);
    context.globalAlpha = 1;
    context.fillRect(x, top - up, BAR_WIDTH, up);
    context.globalAlpha = 0.45;
    context.fillRect(x, top + 1, BAR_WIDTH, Math.max(1, bar * bottom));
  });
  context.globalAlpha = 1;
}

export function WaveformPlayer({
  src,
  title,
  peaks,
  durationMs: knownDurationMs,
  size = "full",
  highlightSeconds = null,
  highlightLabel,
  className,
  onPlay,
  onProgress,
  onSeek,
  onPause,
  onEnded,
}: WaveformPlayerProps) {
  const t = useTranslations("player");
  const audioRef = useRef<HTMLAudioElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const draggingRef = useRef(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [positionMs, setPositionMs] = useState(0);
  const [loadedDurationMs, setLoadedDurationMs] = useState<number | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);

  const durationMs = knownDurationMs ?? loadedDurationMs ?? 0;
  const progress = durationMs > 0 ? Math.min(1, positionMs / durationMs) : 0;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    draw(canvas, peaks, progress, hover);
  }, [peaks, progress, hover]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const observer = new ResizeObserver(() => draw(canvas, peaks, progress, hover));
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [peaks, progress, hover]);

  // Smooth progress while playing; timeupdate alone ticks only about 4 times a second.
  useEffect(() => {
    if (!isPlaying) return;
    let frame = 0;
    const tick = () => {
      const audio = audioRef.current;
      if (audio && !draggingRef.current) setPositionMs(audio.currentTime * 1000);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [isPlaying]);

  useEffect(
    () => () => {
      if (playing === audioRef.current) playing = null;
    },
    [],
  );

  const play = useCallback(() => {
    const audio = audioRef.current;
    if (!audio) return;
    if (playing && playing !== audio) playing.pause();
    playing = audio;
    audio.play().catch(() => setFailed(true));
  }, []);

  const toggle = () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) play();
    else audio.pause();
  };

  /** Seeks once the file's length is known; with preload="none" it may not be yet. */
  const seekTo = useCallback(
    (targetMs: number, startPlaying: boolean) => {
      const audio = audioRef.current;
      if (!audio) return;
      const target = Math.max(0, durationMs > 0 ? Math.min(targetMs, durationMs) : targetMs);
      setPositionMs(target);
      const apply = () => {
        audio.currentTime = target / 1000;
      };
      if (audio.readyState >= HTMLMediaElement.HAVE_METADATA) apply();
      else audio.addEventListener("loadedmetadata", apply, { once: true });
      if (startPlaying && audio.paused) play();
    },
    [durationMs, play],
  );

  const fractionAt = (event: PointerEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width === 0) return 0;
    const fraction = (event.clientX - box.left) / box.width;
    // Logical direction: in RTL the track starts at the right.
    const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
    return Math.min(1, Math.max(0, rtl ? 1 - fraction : fraction));
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    draggingRef.current = true;
    setPositionMs(fractionAt(event) * durationMs);
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const fraction = fractionAt(event);
    setHover(fraction);
    if (draggingRef.current) setPositionMs(fraction * durationMs);
  };

  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    // Like SoundCloud: clicking the waveform plays from there.
    seekTo(fractionAt(event) * durationMs, true);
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
      seekTo(target, false);
    } else if (event.key === " " || event.key === "Enter") {
      event.preventDefault();
      toggle();
    }
  };

  const compact = size === "compact";
  const total = durationMs > 0 ? formatPlayTime(durationMs) : "–:––";
  const current = formatPlayTime(positionMs);

  return (
    <div className={cn("flex flex-col gap-2", className)}>
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={toggle}
          aria-label={t(isPlaying ? "pause" : "play", { track: title })}
          className={cn(
            "grid shrink-0 place-items-center rounded-full bg-waveform-played text-neutral-950 transition-transform hover:scale-105 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
            compact ? "size-9" : "size-12",
          )}
        >
          {isPlaying ? (
            <Pause aria-hidden className={compact ? "size-4" : "size-5"} fill="currentColor" />
          ) : (
            <Play
              aria-hidden
              className={cn(compact ? "size-4" : "size-5", "translate-x-px")}
              fill="currentColor"
            />
          )}
        </button>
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
            <canvas
              ref={canvasRef}
              aria-hidden
              className={cn("block w-full", compact ? "h-10" : "h-20")}
            />
          </div>
          <div className="flex justify-between text-xs text-muted-foreground tabular-nums">
            <span>{current}</span>
            <span>{total}</span>
          </div>
        </div>
      </div>
      <audio
        ref={audioRef}
        src={src}
        // Nothing is fetched (or counted as a play) until the listener presses play.
        preload="none"
        onLoadedMetadata={(event) => {
          const seconds = event.currentTarget.duration;
          if (Number.isFinite(seconds)) setLoadedDurationMs(seconds * 1000);
        }}
        onPlay={(event) => {
          setIsPlaying(true);
          setFailed(false);
          onPlay?.(event.currentTarget.currentTime * 1000);
        }}
        onPause={() => {
          setIsPlaying(false);
          onPause?.();
        }}
        onTimeUpdate={(event) => {
          const element = event.currentTarget;
          const length = Number.isFinite(element.duration) ? element.duration * 1000 : durationMs;
          onProgress?.(element.currentTime * 1000, length);
        }}
        onSeeked={(event) => onSeek?.(event.currentTarget.currentTime * 1000)}
        onEnded={() => {
          setIsPlaying(false);
          setPositionMs(0);
          onEnded?.();
        }}
        onError={() => {
          setIsPlaying(false);
          setFailed(true);
        }}
      />
      {failed ? (
        <p role="alert" className="text-sm text-destructive">
          {t("error")}
        </p>
      ) : null}
      {highlightSeconds !== null && highlightLabel ? (
        <div>
          <button
            type="button"
            onClick={() => seekTo(highlightSeconds * 1000, true)}
            className="rounded-full border px-3 py-1 text-sm hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
          >
            {t("bestMoment", { time: highlightLabel })}
          </button>
        </div>
      ) : null}
    </div>
  );
}
