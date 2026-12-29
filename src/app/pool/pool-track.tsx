"use client";

import { useTranslations } from "next-intl";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { WaveformPlayer } from "@/components/audio/waveform-player";
import { formatPlayTime } from "@/server/domain/audio";
import type { PoolTrack as Track } from "@/server/services/pool";
import { usePoolTracker } from "./pool-visit";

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
  const tracker = usePoolTracker(track.entryId);
  const player = useRef<HTMLDivElement>(null);
  // Next.js keeps this page when somebody opens another one. Its sound would
  // go on there, without a button to stop it and past the track's end.
  useLayoutEffect(() => {
    const box = player.current;
    return () => box?.querySelector("audio")?.pause();
  }, []);
  const base = `/pool/tracks/${track.entryId}`;
  return (
    <div ref={player}>
      {over ? null : (
        <WaveformPlayer
          src={`${base}/audio`}
          title={track.title}
          artist={track.artist}
          artworkUrl={track.hasArtwork ? `${base}/artwork` : null}
          peaks={track.peaks}
          durationMs={track.durationMs}
          highlightSeconds={track.highlightSeconds}
          highlightLabel={
            track.highlightSeconds === null
              ? undefined
              : formatPlayTime(track.highlightSeconds * 1000)
          }
          size="compact"
          onPlay={(positionMs) => tracker.play(positionMs, Date.now())}
          onProgress={(positionMs, durationMs) =>
            tracker.progress(positionMs, durationMs, Date.now(), track.durationMs)
          }
          onSeek={(positionMs) => tracker.seek(positionMs, Date.now())}
          onPause={() => tracker.pause()}
          onEnded={() => tracker.finish()}
        />
      )}
      {/* There from the start, so that a screen reader hears it change. */}
      <p role="status" className="text-sm text-muted-foreground empty:hidden">
        {over ? t("over") : null}
      </p>
    </div>
  );
}
