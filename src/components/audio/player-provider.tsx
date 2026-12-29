"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { jumpsPastEnd } from "@/lib/best-moment";
import { nextQueueIndex, previousQueueIndex } from "@/server/domain/audio-queue";
import {
  PlayerContext,
  usePlayerPosition,
  type AppPlayer,
  type PlayerQueueTrack,
} from "./player-context";
import { createPlayerPosition } from "./player-position";
import { MiniPlayer } from "./mini-player";
import { useLockScreen } from "./use-lock-screen";

interface PlaybackState {
  track: PlayerQueueTrack | null;
  queue: readonly PlayerQueueTrack[];
  queueIndex: number;
  isPlaying: boolean;
  durationMs: number;
  volume: number;
  muted: boolean;
  failed: boolean;
}

const INITIAL_STATE: PlaybackState = {
  track: null,
  queue: [],
  queueIndex: -1,
  isPlaying: false,
  durationMs: 0,
  volume: 0.8,
  muted: false,
  failed: false,
};

const VOLUME_KEY = "linktrack.player.volume";
const MUTED_KEY = "linktrack.player.muted";

function initialPlaybackState(): PlaybackState {
  if (typeof window === "undefined") return INITIAL_STATE;
  const storedVolume = window.localStorage.getItem(VOLUME_KEY);
  const volume = storedVolume === null ? Number.NaN : Number(storedVolume);
  return {
    ...INITIAL_STATE,
    volume: Number.isFinite(volume) && volume >= 0 && volume <= 1 ? volume : INITIAL_STATE.volume,
    muted: window.localStorage.getItem(MUTED_KEY) === "true",
  };
}

export function PlayerProvider({ children }: { children: ReactNode }) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [state, setState] = useState(initialPlaybackState);
  const stateRef = useRef(state);
  const [position] = useState(createPlayerPosition);
  const [artistName, setArtistName] = useState<string | null>(null);

  const update = useCallback((patch: Partial<PlaybackState>) => {
    const next = { ...stateRef.current, ...patch };
    stateRef.current = next;
    setState(next);
  }, []);

  const playCurrent = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || !stateRef.current.track) return;
    audio.play().catch((error: unknown) => {
      // Pausing or switching tracks before playback starts aborts play(); that is no failure.
      if (error instanceof DOMException && error.name === "AbortError") return;
      update({ failed: true, isPlaying: false });
    });
  }, [update]);

  const selectTrack = useCallback(
    (
      track: PlayerQueueTrack,
      queue: readonly PlayerQueueTrack[],
      index: number,
      positionMs: number,
      playAfterSeek: boolean,
    ) => {
      const audio = audioRef.current;
      if (!audio) return;

      const items = queue.length > 0 ? [...queue] : [track];
      const itemIndex = index >= 0 && index < items.length ? index : 0;
      const sameTrack = stateRef.current.track?.id === track.id && audio.src.endsWith(track.src);
      if (!sameTrack) {
        audio.pause();
        audio.src = track.src;
        audio.load();
      }

      const duration = track.durationMs ?? (sameTrack ? stateRef.current.durationMs : 0);
      const target = Math.max(0, duration > 0 ? Math.min(positionMs, duration) : positionMs);
      position.set(target);
      update({
        track,
        queue: items,
        queueIndex: itemIndex,
        durationMs: duration,
        isPlaying: sameTrack && !audio.paused,
        failed: false,
      });

      const applySeek = () => {
        // Asked for before the length was known: past the end, it plays on instead.
        if (duration <= 0 && jumpsPastEnd(target, audio.duration)) {
          position.set(audio.currentTime * 1000);
        } else if (target > 0) audio.currentTime = target / 1000;
        if (playAfterSeek) playCurrent();
      };
      if (target > 0 && audio.readyState < HTMLMediaElement.HAVE_METADATA) {
        audio.addEventListener("loadedmetadata", applySeek, { once: true });
      } else {
        applySeek();
      }
    },
    [playCurrent, position, update],
  );

  const playTrack = useCallback(
    (track: PlayerQueueTrack, queue: readonly PlayerQueueTrack[], index: number) => {
      selectTrack(track, queue, index, 0, true);
    },
    [selectTrack],
  );

  const seekTrack = useCallback(
    (
      track: PlayerQueueTrack,
      queue: readonly PlayerQueueTrack[],
      index: number,
      positionMs: number,
      playAfterSeek: boolean,
    ) => {
      selectTrack(track, queue, index, positionMs, playAfterSeek);
    },
    [selectTrack],
  );

  const togglePlayback = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || !stateRef.current.track) return;
    if (audio.paused) playCurrent();
    else audio.pause();
  }, [playCurrent]);

  const skipBy = useCallback(
    (deltaMs: number) => {
      const audio = audioRef.current;
      const current = stateRef.current;
      if (!audio || !current.track) return;
      const target = audio.currentTime * 1000 + deltaMs;
      selectTrack(current.track, current.queue, current.queueIndex, target, !audio.paused);
    },
    [selectTrack],
  );

  const moveInQueue = useCallback(
    (direction: "next" | "previous") => {
      const current = stateRef.current;
      const index =
        direction === "next"
          ? nextQueueIndex(current.queueIndex, current.queue.length)
          : previousQueueIndex(current.queueIndex, current.queue.length);
      if (index === null) return;
      const track = current.queue[index];
      if (track) selectTrack(track, current.queue, index, 0, true);
    },
    [selectTrack],
  );

  const setVolume = useCallback(
    (volume: number) => update({ volume: Math.max(0, Math.min(1, volume)) }),
    [update],
  );

  const toggleMute = useCallback(() => {
    update({ muted: !stateRef.current.muted });
  }, [update]);

  const close = useCallback(() => {
    const audio = audioRef.current;
    if (audio) {
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
    }
    position.set(0);
    update({
      track: null,
      queue: [],
      queueIndex: -1,
      isPlaying: false,
      durationMs: 0,
      failed: false,
    });
  }, [position, update]);

  useEffect(() => {
    window.localStorage.setItem(VOLUME_KEY, String(state.volume));
    window.localStorage.setItem(MUTED_KEY, String(state.muted));
  }, [state.muted, state.volume]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.volume = state.volume;
    audio.muted = state.muted;
  }, [state.muted, state.volume]);

  useEffect(() => {
    if (!state.isPlaying) return;
    let frame = 0;
    const tick = () => {
      const audio = audioRef.current;
      if (audio && !audio.paused) position.advance(audio.currentTime * 1000);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [position, state.isPlaying]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.code !== "Space" || event.repeat || !stateRef.current.track) return;
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable ||
          target.matches("input, textarea, select, button, a, [role='slider']"))
      ) {
        return;
      }
      event.preventDefault();
      togglePlayback();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [togglePlayback]);

  const { track, queue, queueIndex } = state;
  useLockScreen({
    active: track !== null,
    track: {
      title: track?.title ?? "",
      artist: artistName,
      artworkUrl: track?.artworkUrl ?? null,
    },
    isPlaying: state.isPlaying,
    positionMs: usePlayerPosition(position),
    durationMs: state.durationMs,
    controls: {
      play: playCurrent,
      pause: () => audioRef.current?.pause(),
      seekTo: (positionMs) => {
        const current = stateRef.current;
        if (current.track) {
          selectTrack(
            current.track,
            current.queue,
            current.queueIndex,
            positionMs,
            current.isPlaying,
          );
        }
      },
      previous:
        previousQueueIndex(queueIndex, queue.length) === null
          ? null
          : () => moveInQueue("previous"),
      next: nextQueueIndex(queueIndex, queue.length) === null ? null : () => moveInQueue("next"),
    },
  });

  const value = useMemo<AppPlayer>(
    () => ({
      ...state,
      position,
      playTrack,
      seekTrack,
      togglePlayback,
      skipBy,
      previous: () => moveInQueue("previous"),
      next: () => moveInQueue("next"),
      setVolume,
      toggleMute,
      close,
      setArtistName,
    }),
    [
      close,
      moveInQueue,
      playTrack,
      position,
      seekTrack,
      setVolume,
      skipBy,
      state,
      toggleMute,
      togglePlayback,
    ],
  );

  return (
    <PlayerContext.Provider value={value}>
      {children}
      <audio
        ref={audioRef}
        aria-hidden
        preload="none"
        onPlay={() => update({ isPlaying: true, failed: false })}
        onPause={(event) => {
          position.set(event.currentTarget.currentTime * 1000);
          update({ isPlaying: false });
        }}
        onLoadedMetadata={(event) => {
          const length = event.currentTarget.duration;
          if (Number.isFinite(length)) update({ durationMs: length * 1000 });
        }}
        onTimeUpdate={(event) => position.advance(event.currentTarget.currentTime * 1000)}
        onEnded={() => {
          position.set(0);
          update({ isPlaying: false });
        }}
        onError={() => update({ isPlaying: false, failed: true })}
      />
      <MiniPlayer />
    </PlayerContext.Provider>
  );
}
