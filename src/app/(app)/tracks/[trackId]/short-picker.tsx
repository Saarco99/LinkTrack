"use client";

import { useServerAction } from "@/components/use-server-action";
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState, type PointerEvent } from "react";
import { PlayButton } from "@/components/audio/play-button";
import {
  useOptionalAppPlayer,
  type AppPlayer,
  type PlayerQueueTrack,
} from "@/components/audio/player-context";
import { WaveformCanvas } from "@/components/audio/waveform-canvas";
import { FormError } from "@/components/form-error";
import { Button } from "@/components/ui/button";
import { formatPlayTime } from "@/server/domain/audio";
import { CLIP_SECONDS, lastClipStart } from "@/server/domain/pool-clip";
import { sameUpload } from "@/server/domain/stream-copy";
import type { SavedState } from "./pool-actions";

/** A track that is long enough to choose a part of, with a waveform to choose on. */
export type ShortTrack = PlayerQueueTrack & { peaks: readonly number[]; durationMs: number };

/** A finger that moves less than this wanted to scroll, or only touched it. */
const DRAG_FROM_PX = 4;

/**
 * The 45 seconds that people in the pool hear first: a window on the waveform
 * to drag, and a slider in the form for the keyboard and screen readers. Time
 * runs from left to right in every language, as on the waveform.
 */
export function ShortPicker({
  track,
  first,
  onMove,
}: {
  track: ShortTrack;
  first: number;
  onMove?: (start: number) => void;
}) {
  const t = useTranslations("tracks.pool.short");
  const player = useOptionalAppPlayer();
  const id = useId();
  const [start, setStart] = useState(first);
  const moveTo = (second: number) => {
    setStart(second);
    onMove?.(second);
  };
  const drag = useRef<{ fromX: number; from: number; moved: boolean } | null>(null);
  const last = lastClipStart(track.durationMs);
  const seconds = track.durationMs / 1000;
  const from = (start / seconds) * 100;
  const to = ((start + CLIP_SECONDS) / seconds) * 100;
  const times = {
    from: formatPlayTime(start * 1000),
    to: formatPlayTime((start + CLIP_SECONDS) * 1000),
  };
  const within = (second: number) => Math.min(last, Math.max(0, Math.round(second)));

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const box = event.currentTarget.getBoundingClientRect();
    const pressed = ((event.clientX - box.left) / box.width) * seconds;
    const inside = pressed >= start && pressed <= start + CLIP_SECONDS;
    // Beside the window, the window comes to the finger.
    const grabbed = inside ? start : within(pressed - CLIP_SECONDS / 2);
    drag.current = { fromX: event.clientX, from: grabbed, moved: false };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const held = drag.current;
    if (!held) return;
    const distance = event.clientX - held.fromX;
    if (!held.moved && Math.abs(distance) < DRAG_FROM_PX) return;
    held.moved = true;
    moveTo(within(held.from + (distance / event.currentTarget.clientWidth) * seconds));
  };
  const onPointerUp = () => {
    if (drag.current && !drag.current.moved) moveTo(drag.current.from);
    drag.current = null;
  };

  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={id} className="text-sm font-medium">
        {t("label")}
      </label>
      <p id={`${id}-hint`} className="text-xs text-muted-foreground">
        {t("hint")}
      </p>
      <div className="flex items-center gap-3">
        {player ? <Preview player={player} track={track} start={start} /> : null}
        <div
          dir="ltr"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={() => (drag.current = null)}
          className="relative min-w-0 flex-1 cursor-grab touch-pan-y rounded-sm select-none active:cursor-grabbing has-focus-visible:ring-3 has-focus-visible:ring-ring/50"
        >
          <WaveformCanvas peaks={track.peaks} progress={0} hover={null} className="h-20" />
          <div
            aria-hidden
            className="absolute inset-0"
            style={{ clipPath: `inset(0 ${100 - to}% 0 ${from}%)` }}
          >
            <WaveformCanvas peaks={track.peaks} progress={1} hover={null} className="h-20" />
          </div>
          <div
            aria-hidden
            className="absolute inset-y-0 border-2 border-primary"
            style={{ left: `${from}%`, width: `${to - from}%` }}
          />
          <input
            id={id}
            type="range"
            name="clipStart"
            min={0}
            max={last}
            step={1}
            value={start}
            onChange={(event) => moveTo(Number(event.currentTarget.value))}
            aria-describedby={`${id}-hint`}
            aria-valuetext={t("times", times)}
            className="sr-only"
          />
        </div>
      </div>
      <p className="font-pixel text-xs text-muted-foreground tabular-nums">{t("times", times)}</p>
    </div>
  );
}

/** Plays just the chosen part in the app's own player, and stops when the window moves. */
function Preview({
  player,
  track,
  start,
}: {
  player: AppPlayer;
  track: ShortTrack;
  start: number;
}) {
  const t = useTranslations("tracks.pool.short");
  const [heardFrom, setHeardFrom] = useState<number | null>(null);
  // Its MP3 copy may have come while the player went on with the upload.
  const mine =
    heardFrom !== null && player.track?.id === track.id && sameUpload(player.track.src, track.src);
  const playing = mine && player.isPlaying;
  const { position, togglePlayback } = player;
  useEffect(() => {
    if (!playing) return;
    return position.subscribe(() => {
      if (heardFrom === start && position.get() < (start + CLIP_SECONDS) * 1000) return;
      togglePlayback();
      setHeardFrom(null);
    });
  }, [playing, position, heardFrom, start, togglePlayback]);
  return (
    <PlayButton
      label={t(playing ? "stop" : "hear")}
      playing={playing}
      onClick={() => {
        if (playing) return togglePlayback();
        setHeardFrom(start);
        player.seekTrack(track, [track], 0, start * 1000, "always");
      }}
    />
  );
}

/** For a track that is in: the feed starts at the new place at once. */
export function MoveShort({
  action,
  track,
  start,
}: {
  action: (state: SavedState, formData: FormData) => Promise<SavedState>;
  track: ShortTrack;
  start: number;
}) {
  const t = useTranslations("tracks.pool.short");
  const [chosen, setChosen] = useState(start);
  // The answer belongs to the place that was sent, not to one chosen since.
  const [answer, send, pending, notReached] = useServerAction<{
    state: SavedState;
    start: number | null;
  }>(
    async (previous, formData) => ({
      state: await action(previous.state, formData),
      start: Number(formData.get("clipStart")),
    }),
    { state: "idle", start: null },
  );
  const state = answer.start === chosen ? answer.state : "idle";
  return (
    <form action={send} className="flex max-w-xl flex-col items-start gap-3 border-t pt-4">
      <div className="w-full">
        <ShortPicker track={track} first={start} onMove={setChosen} />
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" variant="outline" pending={pending}>
          {t("save")}
        </Button>
        <span role="status" className="text-sm text-muted-foreground">
          {state === "saved" && !pending && !notReached ? t("saved") : null}
        </span>
      </div>
      <FormError message={state === "error" ? t("failed") : null} />
    </form>
  );
}
