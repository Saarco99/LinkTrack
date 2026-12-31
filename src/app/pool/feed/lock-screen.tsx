"use client";

import { useLockScreen } from "@/components/audio/use-lock-screen";
import type { FeedTrack } from "@/server/services/pool-feed";
import { theSound, useSoundPosition } from "./the-sound";

/** What the phone shows while it is locked: the short from 0 to 45 seconds, or the whole track. */
export function LockScreen({
  track,
  full,
  playing,
  previous,
  next,
}: {
  track: FeedTrack;
  full: boolean;
  playing: boolean;
  previous: (() => void) | null;
  next: (() => void) | null;
}) {
  const positionMs = useSoundPosition(track, playing);
  const beginMs = full ? 0 : track.clip.startSeconds * 1000;
  useLockScreen({
    active: true,
    track: {
      title: track.title,
      artist: track.artist,
      artworkUrl: track.hasArtwork ? `/pool/tracks/${track.entryId}/artwork` : null,
    },
    isPlaying: playing,
    positionMs: Math.max(0, positionMs - beginMs),
    durationMs: full ? (track.durationMs ?? 0) : track.clip.seconds * 1000,
    controls: {
      play: () => theSound().play(),
      pause: () => theSound().pause(),
      seekTo: (ms) => theSound().seek((beginMs + ms) / 1000),
      previous,
      next,
    },
  });
  return null;
}
