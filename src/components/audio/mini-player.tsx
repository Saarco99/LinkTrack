"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { useEffect, useRef, type KeyboardEvent, type PointerEvent } from "react";
import { TrackArtwork } from "@/components/track-artwork";
import { PixelEqualizer } from "@/components/pixel/equalizer";
import { PixelIcon } from "@/components/pixel/icons";
import { cn } from "@/lib/utils";
import { formatPlayTime } from "@/server/domain/audio";
import { nextQueueIndex, previousQueueIndex } from "@/server/domain/audio-queue";
import { useOptionalAppPlayer } from "./player-context";
import { WaveformCanvas } from "./waveform-canvas";

const VOLUME_STEP = 0.05;
const SEEK_STEP_MS = 5000;
/** Read by the app layout, which pads the page so the player never covers its last buttons. */
const SPACE_VARIABLE = "--mini-player-space";
/** Room between the page's last line and the player. */
const SPACE_GAP_PX = 16;

export function MiniPlayer() {
  const player = useOptionalAppPlayer();
  const t = useTranslations("player");
  const seekRef = useRef<HTMLDivElement>(null);
  const volumeRef = useRef<HTMLDivElement>(null);
  const asideRef = useRef<HTMLElement>(null);
  const visible = Boolean(player?.track);

  useEffect(() => {
    const root = document.documentElement;
    const aside = asideRef.current;
    if (!visible || !aside) return;
    const observer = new ResizeObserver(() =>
      root.style.setProperty(SPACE_VARIABLE, `${aside.offsetHeight + SPACE_GAP_PX}px`),
    );
    observer.observe(aside);
    return () => {
      observer.disconnect();
      root.style.removeProperty(SPACE_VARIABLE);
    };
  }, [visible]);

  if (!player?.track) return null;

  const track = player.track;
  const durationMs = player.durationMs;
  const progress = durationMs > 0 ? Math.min(1, player.positionMs / durationMs) : 0;
  const current = formatPlayTime(player.positionMs);
  const total = durationMs > 0 ? formatPlayTime(durationMs) : "–:––";
  const seek = (positionMs: number) =>
    player.seekTrack(track, player.queue, player.queueIndex, positionMs, player.isPlaying);

  const fractionAt = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width === 0) return 0;
    const fraction = (event.clientX - box.left) / box.width;
    const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
    return Math.min(1, Math.max(0, rtl ? 1 - fraction : fraction));
  };

  const setVolumeAt = (event: PointerEvent<HTMLDivElement>) => player.setVolume(fractionAt(event));

  const seekKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
    const forward = rtl ? "ArrowLeft" : "ArrowRight";
    const back = rtl ? "ArrowRight" : "ArrowLeft";
    const targets: Record<string, number> = {
      [forward]: player.positionMs + SEEK_STEP_MS,
      [back]: player.positionMs - SEEK_STEP_MS,
      ArrowUp: player.positionMs + SEEK_STEP_MS,
      ArrowDown: player.positionMs - SEEK_STEP_MS,
      Home: 0,
      End: durationMs,
    };
    const target = targets[event.key];
    if (target !== undefined) {
      event.preventDefault();
      seek(target);
    }
  };

  const volumeKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
    const changes: Record<string, number> = {
      [rtl ? "ArrowLeft" : "ArrowRight"]: VOLUME_STEP,
      ArrowUp: VOLUME_STEP,
      [rtl ? "ArrowRight" : "ArrowLeft"]: -VOLUME_STEP,
      ArrowDown: -VOLUME_STEP,
      Home: -1,
      End: 1,
    };
    const change = changes[event.key];
    if (change !== undefined) {
      event.preventDefault();
      player.setVolume(change === -1 ? 0 : change === 1 ? 1 : player.volume + change);
    }
  };

  const previousAvailable = previousQueueIndex(player.queueIndex, player.queue.length) !== null;
  const nextAvailable = nextQueueIndex(player.queueIndex, player.queue.length) !== null;

  return (
    <aside
      ref={asideRef}
      role="region"
      aria-label={t("miniPlayer")}
      className="fixed inset-x-2 bottom-[calc(4.25rem+env(safe-area-inset-bottom))] z-30 md:right-8 md:bottom-4 md:left-[calc(15rem+2rem)]"
    >
      <div className="pixel-box mx-auto flex max-w-5xl flex-col gap-1 border border-signal bg-card/95 p-2 shadow-[0_0_16px_var(--signal)] backdrop-blur sm:p-3">
        <div className="flex min-w-0 items-center gap-2">
          <Link
            href={track.href}
            aria-label={t("openTrack", { track: track.title })}
            className="shrink-0 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
          >
            <TrackArtwork url={track.artworkUrl} className="size-9 rounded-none sm:size-11" />
          </Link>
          <div className="min-w-0 flex-1">
            <Link
              href={track.href}
              className="block truncate font-pixel text-xs text-signal neon-text hover:underline sm:text-sm"
            >
              {track.title}
            </Link>
            <div className="flex items-center gap-2 font-pixel text-[0.65rem] tabular-nums text-muted-foreground">
              <span>{current}</span>
              {player.isPlaying ? <PixelEqualizer /> : null}
              <span>/ {total}</span>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-0.5 sm:gap-1">
            <PlayerButton
              label={t("previousTrack")}
              icon="previous"
              onClick={player.previous}
              disabled={!previousAvailable}
            />
            <PlayerButton
              label={t("skipBack")}
              icon="rewind"
              onClick={() => player.skipBy(-10_000)}
            />
            <PlayerButton
              label={t(player.isPlaying ? "pause" : "play", { track: track.title })}
              icon={player.isPlaying ? "pause" : "play"}
              onClick={player.togglePlayback}
              className="bg-signal/20 text-signal"
            />
            <PlayerButton
              label={t("skipForward")}
              icon="fastForward"
              onClick={() => player.skipBy(10_000)}
            />
            <PlayerButton
              label={t("nextTrack")}
              icon="next"
              onClick={player.next}
              disabled={!nextAvailable}
            />
          </div>
          <PlayerButton
            label={t("closeMiniPlayer")}
            icon="close"
            onClick={player.close}
            className="ms-1"
          />
        </div>

        <div className="flex items-center gap-2">
          <span className="w-8 shrink-0 text-end font-pixel text-[0.6rem] tabular-nums text-muted-foreground">
            {current}
          </span>
          <div
            ref={seekRef}
            role="slider"
            tabIndex={0}
            aria-label={t("position", { track: track.title })}
            aria-valuemin={0}
            aria-valuemax={Math.round(durationMs / 1000)}
            aria-valuenow={Math.round(player.positionMs / 1000)}
            aria-valuetext={t("positionText", { current, total })}
            onPointerDown={(event) => {
              event.currentTarget.setPointerCapture(event.pointerId);
              seek(fractionAt(event) * durationMs);
            }}
            onPointerMove={(event) => {
              if (event.buttons === 1) seek(fractionAt(event) * durationMs);
            }}
            onPointerUp={(event) => seek(fractionAt(event) * durationMs)}
            onKeyDown={seekKeyDown}
            className="min-w-0 flex-1 cursor-pointer touch-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:outline-none"
          >
            <WaveformCanvas
              peaks={track.peaks}
              progress={progress}
              hover={null}
              className="h-5 sm:h-6"
            />
          </div>
          <span className="w-8 shrink-0 font-pixel text-[0.6rem] tabular-nums text-muted-foreground">
            {total}
          </span>
          <PlayerButton
            label={t(player.muted ? "unmute" : "mute")}
            icon={player.muted ? "mute" : "volume"}
            onClick={player.toggleMute}
          />
          <div
            ref={volumeRef}
            role="slider"
            tabIndex={0}
            aria-label={t("volume")}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(player.volume * 100)}
            aria-valuetext={t("volumeText", { percent: Math.round(player.volume * 100) })}
            onPointerDown={(event) => {
              event.currentTarget.setPointerCapture(event.pointerId);
              setVolumeAt(event);
            }}
            onPointerMove={(event) => {
              if (event.buttons === 1) setVolumeAt(event);
            }}
            onPointerUp={setVolumeAt}
            onKeyDown={volumeKeyDown}
            className={cn(
              "w-12 shrink-0 cursor-pointer touch-none focus-visible:ring-2 focus-visible:ring-signal focus-visible:outline-none sm:w-20",
              player.muted && "opacity-50",
            )}
          >
            <div className="h-2 border border-signal/50 bg-secondary">
              <div className="h-full bg-signal" style={{ width: `${player.volume * 100}%` }} />
            </div>
          </div>
        </div>
        {player.failed ? (
          <p role="alert" className="text-xs text-destructive">
            {t("error")}
          </p>
        ) : null}
      </div>
    </aside>
  );
}

function PlayerButton({
  label,
  icon,
  onClick,
  disabled = false,
  className,
}: {
  label: string;
  icon:
    "previous" | "next" | "rewind" | "fastForward" | "play" | "pause" | "mute" | "volume" | "close";
  onClick: () => void;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "grid size-7 shrink-0 place-items-center border border-transparent bg-secondary text-muted-foreground hover:border-signal hover:text-signal focus-visible:ring-2 focus-visible:ring-signal focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-30 sm:size-8",
        className,
      )}
    >
      <PixelIcon name={icon} className="size-3.5 sm:size-4" />
    </button>
  );
}
