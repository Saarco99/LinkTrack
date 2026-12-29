"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { WaveformPlayer } from "@/components/audio/waveform-player";
import { formatPlayTime } from "@/server/domain/audio";
import type { PoolTrack as Track } from "@/server/services/pool";

/** The longest wait a browser's timer can hold. */
const LONGEST_TIMER_MS = 2 ** 31 - 1;

/** True once the time is over, also after a phone slept through the end. */
function useIsOver(msLeft: number): boolean {
  const [endsAt] = useState(() => Date.now() + msLeft);
  const [over, setOver] = useState(false);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const check = () => {
      clearTimeout(timer);
      const left = endsAt - Date.now();
      if (left <= 0) setOver(true);
      else timer = setTimeout(check, Math.min(left, LONGEST_TIMER_MS));
    };
    check();
    document.addEventListener("visibilitychange", check);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [endsAt]);
  return over;
}

/** The player, until the track's time is over: then it and what it loaded are gone. */
export function PoolTrackPlayer({ track }: { track: Track }) {
  const t = useTranslations("pool.track");
  const over = useIsOver(track.msLeft);
  if (over) {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        {t("over")}
      </p>
    );
  }
  const base = `/pool/tracks/${track.entryId}`;
  return (
    <WaveformPlayer
      src={`${base}/audio`}
      title={track.title}
      artist={track.artist}
      artworkUrl={track.hasArtwork ? `${base}/artwork` : null}
      peaks={track.peaks}
      durationMs={track.durationMs}
      highlightSeconds={track.highlightSeconds}
      highlightLabel={
        track.highlightSeconds === null ? undefined : formatPlayTime(track.highlightSeconds * 1000)
      }
      size="compact"
    />
  );
}
