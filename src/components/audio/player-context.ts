"use client";

import { createContext, useContext } from "react";
import type { PlayerQueueTrack } from "@/server/domain/audio-queue";

export type { PlayerQueueTrack } from "@/server/domain/audio-queue";

export interface AppPlayer {
  track: PlayerQueueTrack | null;
  queue: readonly PlayerQueueTrack[];
  queueIndex: number;
  isPlaying: boolean;
  positionMs: number;
  durationMs: number;
  volume: number;
  muted: boolean;
  failed: boolean;
  playTrack(track: PlayerQueueTrack, queue: readonly PlayerQueueTrack[], index: number): void;
  seekTrack(
    track: PlayerQueueTrack,
    queue: readonly PlayerQueueTrack[],
    index: number,
    positionMs: number,
    playAfterSeek: boolean,
  ): void;
  togglePlayback(): void;
  skipBy(deltaMs: number): void;
  previous(): void;
  next(): void;
  setVolume(volume: number): void;
  toggleMute(): void;
  close(): void;
  /** The name the phone's lock screen shows under the track title. */
  setArtistName(name: string): void;
}

export const PlayerContext = createContext<AppPlayer | null>(null);

export function useOptionalAppPlayer(): AppPlayer | null {
  return useContext(PlayerContext);
}
