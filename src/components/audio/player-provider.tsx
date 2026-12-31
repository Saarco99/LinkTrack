"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { jumpsPastEnd } from "@/lib/best-moment";
import { nextQueueIndex, previousQueueIndex } from "@/server/domain/audio-queue";
import { sameUpload } from "@/server/domain/stream-copy";
import {
  PlayerContext,
  usePlayerPosition,
  type AppPlayer,
  type PlayerQueueTrack,
  type StartOnJump,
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
  /** The jump that waits for a track's length. */
  const pendingJump = useRef<AbortController | null>(null);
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
      startPlaying: boolean,
    ) => {
      const audio = audioRef.current;
      if (!audio) return;

      const items = queue.length > 0 ? [...queue] : [track];
      const itemIndex = index >= 0 && index < items.length ? index : 0;
      const loaded = stateRef.current.track;
      const sameTrack = loaded?.id === track.id && sameUpload(loaded.src, track.src);
      if (!sameTrack) {
        audio.pause();
        audio.src = track.src;
        audio.load();
      }

      const duration = track.durationMs ?? (sameTrack ? stateRef.current.durationMs : 0);
      const target = Math.max(0, duration > 0 ? Math.min(positionMs, duration) : positionMs);
      position.set(target);
      update({
        // The copy can arrive while the original plays: the sound goes on from the file it began with.
        track: sameTrack ? { ...track, src: loaded.src } : track,
        queue: items,
        queueIndex: itemIndex,
        durationMs: duration,
        isPlaying: sameTrack && !audio.paused,
        failed: false,
      });

      pendingJump.current?.abort();
      const applyJump = () => {
        pendingJump.current = null;
        // Asked for before the length was known: past the end, it plays on instead.
        if (duration <= 0 && jumpsPastEnd(target, audio.duration)) {
          position.set(audio.currentTime * 1000);
        } else {
          audio.currentTime = target / 1000;
          position.set(target);
        }
      };
      if (audio.readyState < HTMLMediaElement.HAVE_METADATA) {
        // Only the last jump counts, and none lands in a track that came in since.
        const jump = new AbortController();
        pendingJump.current = jump;
        audio.addEventListener("loadedmetadata", applyJump, { once: true, signal: jump.signal });
      } else {
        applyJump();
      }
      // At once, not when the length is known: a pause pressed in between stays a pause.
      if (startPlaying) playCurrent();
    },
    [playCurrent, position, update],
  );

  const playTrack = useCallback(
    (track: PlayerQueueTrack, queue: readonly PlayerQueueTrack[], index: number) => {
      selectTrack(track, queue, index, 0, true);
    },
    [selectTrack],
  );

  /** A jump. The audio, not the page, knows whether music plays: the page hears of a pause later. */
  const seekTrack = useCallback(
    (
      track: PlayerQueueTrack,
      queue: readonly PlayerQueueTrack[],
      index: number,
      positionMs: number,
      start: StartOnJump,
    ) => {
      const { track: current } = stateRef.current;
      const other = current?.id !== track.id || !sameUpload(current.src, track.src);
      selectTrack(
        track,
        queue,
        index,
        positionMs,
        start === "always" || (start === "other" && other),
      );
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
      const from = pendingJump.current ? position.get() : audio.currentTime * 1000;
      const target = from + deltaMs;
      seekTrack(current.track, current.queue, current.queueIndex, target, "never");
    },
    [position, seekTrack],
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
    pendingJump.current?.abort();
    pendingJump.current = null;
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

  // Next.js keeps this page while somebody is in the track pool, which has its own sound.
  useLayoutEffect(() => {
    const audio = audioRef.current;
    return () => audio?.pause();
  }, []);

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
      if (audio && !audio.paused && !pendingJump.current) {
        position.advance(audio.currentTime * 1000);
      }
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
          seekTrack(current.track, current.queue, current.queueIndex, positionMs, "never");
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
          if (!pendingJump.current) position.set(event.currentTarget.currentTime * 1000);
          update({ isPlaying: false });
        }}
        onLoadedMetadata={(event) => {
          const length = event.currentTarget.duration;
          if (Number.isFinite(length)) update({ durationMs: length * 1000 });
        }}
        onTimeUpdate={(event) => {
          if (!pendingJump.current) position.advance(event.currentTarget.currentTime * 1000);
        }}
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
