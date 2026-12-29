"use client";

import { createContext, useContext, useSyncExternalStore } from "react";
import type { PlayerQueueTrack } from "@/server/domain/audio-queue";
import type { PlayerPosition } from "./player-position";

export type { PlayerQueueTrack } from "@/server/domain/audio-queue";

/** What a jump starts: a paused track too, only a track that is not in the player yet, or nothing. */
export type StartOnJump = "always" | "other" | "never";

export interface AppPlayer {
  track: PlayerQueueTrack | null;
  queue: readonly PlayerQueueTrack[];
  queueIndex: number;
  isPlaying: boolean;
  /** Read it with usePlayerPosition: it moves while a track plays. */
  position: PlayerPosition;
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
    start: StartOnJump,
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

/** Where the player is, or 0 for a player that does not follow it, which is then never drawn for it. */
export function usePlayerPosition(position: PlayerPosition, follows = true): number {
  return useSyncExternalStore(
    position.subscribe,
    () => (follows ? position.get() : 0),
    () => 0,
  );
}
