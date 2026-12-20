"use client";

import { useEffect, useEffectEvent } from "react";
import { lockScreenPosition, skipTarget } from "@/server/domain/media-session";

export interface LockScreenTrack {
  title: string;
  artist: string | null;
  artworkUrl: string | null;
}

export interface LockScreenControls {
  play(): void;
  pause(): void;
  seekTo(positionMs: number): void;
  /** Null when there is no track before or after: the phone then offers 10-second jumps. */
  previous: (() => void) | null;
  next: (() => void) | null;
}

/** The player that last took the lock screen. An older one must not clear it when it stops. */
let owner: object | null = null;

function setHandler(action: MediaSessionAction, handler: MediaSessionActionHandler | null) {
  try {
    navigator.mediaSession.setActionHandler(action, handler);
  } catch {
    // This browser does not know the action; its own default stays.
  }
}

const ACTIONS: MediaSessionAction[] = [
  "play",
  "pause",
  "seekto",
  "seekbackward",
  "seekforward",
  "previoustrack",
  "nexttrack",
];

/**
 * Tells the phone what plays, so the lock screen and control centre show the
 * track, the artist and the artwork, and their buttons and progress bar work.
 */
export function useLockScreen({
  active,
  track,
  isPlaying,
  positionMs,
  durationMs,
  controls,
}: {
  active: boolean;
  track: LockScreenTrack;
  isPlaying: boolean;
  positionMs: number;
  durationMs: number;
  controls: LockScreenControls;
}) {
  const { title, artist, artworkUrl } = track;
  const hasPrevious = controls.previous !== null;
  const hasNext = controls.next !== null;
  const latest = useEffectEvent(() => ({ controls, positionMs, durationMs }));

  useEffect(() => {
    if (!active || !("mediaSession" in navigator)) return;
    const me = {};
    owner = me;
    const session = navigator.mediaSession;
    if (typeof MediaMetadata !== "undefined") {
      session.metadata = new MediaMetadata({
        title,
        artist: artist ?? "",
        artwork: artworkUrl ? [{ src: new URL(artworkUrl, location.href).href }] : [],
      });
    }
    setHandler("play", () => latest().controls.play());
    setHandler("pause", () => latest().controls.pause());
    setHandler("seekto", (details) => {
      if (details.seekTime !== undefined) latest().controls.seekTo(details.seekTime * 1000);
    });
    // Phones show either track buttons or 10-second jumps, so jumps only where
    // there is no track to move to.
    const jump = (direction: "forward" | "backward") => (details: MediaSessionActionDetails) => {
      const now = latest();
      now.controls.seekTo(
        skipTarget(now.positionMs, now.durationMs, direction, details.seekOffset ?? undefined),
      );
    };
    setHandler("seekbackward", hasPrevious ? null : jump("backward"));
    setHandler("seekforward", hasNext ? null : jump("forward"));
    setHandler("previoustrack", hasPrevious ? () => latest().controls.previous?.() : null);
    setHandler("nexttrack", hasNext ? () => latest().controls.next?.() : null);
    return () => {
      if (owner !== me) return;
      owner = null;
      session.metadata = null;
      session.playbackState = "none";
      for (const action of ACTIONS) setHandler(action, null);
    };
  }, [active, title, artist, artworkUrl, hasPrevious, hasNext]);

  useEffect(() => {
    if (!active || !("mediaSession" in navigator)) return;
    navigator.mediaSession.playbackState = isPlaying ? "playing" : "paused";
  }, [active, isPlaying]);

  // Once a second is enough: while it plays, the phone moves the mark itself.
  const second = Math.floor(positionMs / 1000);
  useEffect(() => {
    if (!active || !("mediaSession" in navigator)) return;
    const state = lockScreenPosition(second * 1000, durationMs);
    if (!state) return;
    try {
      navigator.mediaSession.setPositionState(state);
    } catch {
      // Older browsers have no progress bar on the lock screen.
    }
  }, [active, second, durationMs, isPlaying]);
}
