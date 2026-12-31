"use client";

import { useEffect, useEffectEvent, useState, useSyncExternalStore } from "react";
import { playedTo } from "@/components/audio/player-position";
import {
  FeedSound,
  type FeedSoundEvents,
  type FeedSoundState,
  type FeedSoundTrack,
} from "./feed-sound";

/*
 * One sound for as long as this tab stays on the site. A phone lets only the
 * two players that were pressed once start by themselves, so a look at another
 * page of the pool must not leave us with new ones.
 */
let made: FeedSound | null = null;
let hearer: FeedSoundEvents = {};

/** Only in the browser. */
export function theSound(): FeedSound {
  made ??= new FeedSound([new Audio(), new Audio()], {
    onPlay: (...heard) => hearer.onPlay?.(...heard),
    onProgress: (...heard) => hearer.onProgress?.(...heard),
    onSeek: (...heard) => hearer.onSeek?.(...heard),
    onPause: (...heard) => hearer.onPause?.(...heard),
    onLap: (...heard) => hearer.onLap?.(...heard),
    onEnd: (...heard) => hearer.onEnd?.(...heard),
    onRefused: (...heard) => hearer.onRefused?.(...heard),
    onStale: (...heard) => hearer.onStale?.(...heard),
  });
  return made;
}

export const soundIsOn = (): boolean => made?.state().playing ?? false;

const SILENT: FeedSoundState = {
  entryId: null,
  full: false,
  playing: false,
  waiting: false,
  started: false,
  failed: false,
};

export const useSoundState = (): FeedSoundState =>
  useSyncExternalStore(
    (changed) => theSound().subscribe(changed),
    () => made?.state() ?? SILENT,
    () => SILENT,
  );

/** Hears what the sound does while a feed is open. When it closes, the sound goes with it. */
export function useSoundEvents(events: Required<FeedSoundEvents>): void {
  const latest = useEffectEvent(() => events);
  useEffect(() => {
    hearer = {
      onPlay: (...heard) => latest().onPlay(...heard),
      onProgress: (...heard) => latest().onProgress(...heard),
      onSeek: (...heard) => latest().onSeek(...heard),
      onPause: (...heard) => latest().onPause(...heard),
      onLap: (...heard) => latest().onLap(...heard),
      onEnd: (...heard) => latest().onEnd(...heard),
      onRefused: (...heard) => latest().onRefused(...heard),
      onStale: (...heard) => latest().onStale(...heard),
    };
    return () => {
      theSound().leave();
      hearer = {};
    };
  }, []);
}

/** Where a track is, in milliseconds of the whole of it, about ten times a second while it plays. */
export function useSoundPosition(track: FeedSoundTrack, running: boolean): number {
  const [shown, show] = useState(() => track.clip.startSeconds * 1000);
  const read = useEffectEvent(() => theSound().positionOf(track) * 1000);
  useEffect(() => {
    const exact = () => show(read());
    exact();
    if (!running) return theSound().subscribe(exact);
    let frame = requestAnimationFrame(function next() {
      theSound().tick();
      // Read here: React runs the line below while it draws, where an effect event may not be called.
      const now = read();
      show((before) => playedTo(before, now));
      frame = requestAnimationFrame(next);
    });
    return () => cancelAnimationFrame(frame);
  }, [running, track.entryId]);
  return shown;
}
