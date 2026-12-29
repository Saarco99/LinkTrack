"use client";

import { useTranslations } from "next-intl";
import {
  useCallback,
  useEffect,
  useId,
  useImperativeHandle,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type Ref,
} from "react";
import { PixelEqualizer } from "@/components/pixel/equalizer";
import { bestMomentInside, jumpsPastEnd } from "@/lib/best-moment";
import { cn } from "@/lib/utils";
import { formatPlayTime } from "@/server/domain/audio";
import { SharedWaveformPlayer } from "./shared-waveform-player";
import { PlayButton } from "./play-button";
import { useOptionalAppPlayer, type PlayerQueueTrack } from "./player-context";
import { playedTo } from "./player-position";
import { useLockScreen } from "./use-lock-screen";
import { WaveformCanvas } from "./waveform-canvas";

/** Hooks for listen tracking; positions and lengths in milliseconds. */
export interface PlaybackEvents {
  onPlay?: (positionMs: number) => void;
  onProgress?: (positionMs: number, durationMs: number) => void;
  onSeek?: (positionMs: number) => void;
  onPause?: () => void;
  onEnded?: () => void;
}

export interface WaveformPlayerProps extends PlaybackEvents {
  src: string;
  title: string;
  peaks: readonly number[] | null;
  trackId?: string;
  artworkUrl?: string | null;
  /** Shown on the phone's lock screen under the title. */
  artist?: string | null;
  /** The tracks before and after, for the lock screen's buttons (a release). */
  onPreviousTrack?: (() => void) | null;
  onNextTrack?: (() => void) | null;
  queue?: readonly PlayerQueueTrack[];
  /** Known up front for uploads, so the player shows the length before loading. */
  durationMs: number | null;
  size?: "compact" | "full";
  /** The "best moment", in seconds. */
  highlightSeconds?: number | null;
  highlightLabel?: string;
  className?: string;
  /** Starts and stops this player from outside it. Listening pages only. */
  controls?: Ref<{ play(): void; pause(): void }>;
  /**
   * "metadata" loads the file's start and length with the page, so pressing
   * play starts at once and a seek can go out before it. Listening pages only.
   */
  preload?: "metadata" | "none";
}

const SEEK_STEP_MS = 5000;

// One track plays at a time across every player on the page.
let playing: HTMLAudioElement | null = null;
/** The player the lock screen follows: the one started last. */
let lockScreenOwner: string | null = null;

export function WaveformPlayer({ ...props }: WaveformPlayerProps) {
  const player = useOptionalAppPlayer();
  return player ? (
    <SharedWaveformPlayer {...props} player={player} />
  ) : (
    <StandaloneWaveformPlayer {...props} />
  );
}

function StandaloneWaveformPlayer({
  src,
  title,
  artist = null,
  artworkUrl = null,
  onPreviousTrack = null,
  onNextTrack = null,
  peaks,
  durationMs: knownDurationMs,
  size = "full",
  highlightSeconds = null,
  highlightLabel,
  className,
  controls,
  preload = "none",
  onPlay,
  onProgress,
  onSeek,
  onPause,
  onEnded,
}: WaveformPlayerProps) {
  const t = useTranslations("player");
  const audioRef = useRef<HTMLAudioElement>(null);
  const draggingRef = useRef(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [positionMs, setPositionMs] = useState(0);
  const [loadedDurationMs, setLoadedDurationMs] = useState<number | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  const playerId = useId();
  /** Goes up at every start, so that the lock screen hears of each one. */
  const [starts, setStarts] = useState(0);

  // The next track of a release comes into the same player, and the same audio
  // element: phones let only an element that was tapped once start by itself.
  const [shownSrc, setShownSrc] = useState(src);
  if (src !== shownSrc) {
    setShownSrc(src);
    setIsPlaying(false);
    setPositionMs(0);
    setLoadedDurationMs(null);
    setFailed(false);
  }

  const durationMs = knownDurationMs ?? loadedDurationMs ?? 0;
  const progress = durationMs > 0 ? Math.min(1, positionMs / durationMs) : 0;

  // The file's start can load before React listens for it: its length was then
  // announced to nobody, and is read here instead.
  useEffect(() => {
    const audio = audioRef.current;
    if (audio && audio.readyState >= HTMLMediaElement.HAVE_METADATA) {
      const seconds = audio.duration;
      if (Number.isFinite(seconds)) setLoadedDurationMs(seconds * 1000);
    }
  }, [src]);

  // Smooth progress while the page is on screen; timeupdate alone ticks only about 4 times a second.
  useEffect(() => {
    if (!isPlaying) return;
    let frame = 0;
    const tick = () => {
      const audio = audioRef.current;
      if (audio && !draggingRef.current) {
        setPositionMs((shown) => playedTo(shown, audio.currentTime * 1000));
      }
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
    // The phone gets the title before the sound: an iPhone may show the page's
    // name for as long as it has none.
    lockScreenOwner = playerId;
    setStarts((count) => count + 1);
    audio.play().catch((error: unknown) => {
      // Another track came in, or the browser wants a press first: both leave
      // a player that works.
      const harmless =
        error instanceof DOMException &&
        (error.name === "AbortError" || error.name === "NotAllowedError");
      if (!harmless) setFailed(true);
    });
  }, [playerId]);

  useImperativeHandle(controls, () => ({ play, pause: () => audioRef.current?.pause() }), [play]);

  const toggle = () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) play();
    else audio.pause();
  };

  /**
   * Seeks once the file's length is known; it may still be loading. A jump
   * that turns out to be past the end is dropped, so the music is not over at once.
   */
  const seekTo = useCallback(
    (targetMs: number, startPlaying: boolean) => {
      const audio = audioRef.current;
      if (!audio) return;
      const target = Math.max(0, durationMs > 0 ? Math.min(targetMs, durationMs) : targetMs);
      setPositionMs(target);
      const apply = () => {
        // Not into a track that came in while this one was loading.
        if (audio.getAttribute("src") !== src) return;
        if (durationMs <= 0 && jumpsPastEnd(target, audio.duration)) {
          setPositionMs(audio.currentTime * 1000);
          return;
        }
        audio.currentTime = target / 1000;
      };
      if (audio.readyState >= HTMLMediaElement.HAVE_METADATA) apply();
      else audio.addEventListener("loadedmetadata", apply, { once: true });
      if (startPlaying && audio.paused) play();
    },
    [durationMs, play, src],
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

  useLockScreen({
    active: starts > 0 && lockScreenOwner === playerId,
    track: { title, artist, artworkUrl },
    isPlaying,
    positionMs,
    durationMs,
    controls: {
      play,
      pause: () => audioRef.current?.pause(),
      seekTo: (target) => seekTo(target, false),
      previous: onPreviousTrack,
      next: onNextTrack,
    },
  });

  const compact = size === "compact";
  const total = durationMs > 0 ? formatPlayTime(durationMs) : "–:––";
  const current = formatPlayTime(positionMs);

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
              peaks={peaks}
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
      <audio
        ref={audioRef}
        src={src}
        // An iPhone's lock screen falls back to it; the element itself is never seen.
        title={title}
        // Loading counts nothing: opens and plays come only from the page's beacons.
        preload={preload}
        onLoadedMetadata={(event) => {
          const seconds = event.currentTarget.duration;
          if (Number.isFinite(seconds)) setLoadedDurationMs(seconds * 1000);
        }}
        onPlay={(event) => {
          lockScreenOwner = playerId;
          setStarts((count) => count + 1);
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
          // A locked phone draws no frames, and its buttons still need the place.
          if (!draggingRef.current) {
            setPositionMs((shown) => playedTo(shown, element.currentTime * 1000));
          }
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
      {highlightSeconds !== null &&
      highlightLabel &&
      bestMomentInside(highlightSeconds, durationMs) ? (
        <div>
          <button
            type="button"
            onClick={() => seekTo(highlightSeconds * 1000, true)}
            className="rounded-full border px-3 py-1 text-sm pointer-coarse:min-h-11 hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
          >
            {t("bestMoment", { time: highlightLabel })}
          </button>
        </div>
      ) : null}
    </div>
  );
}
